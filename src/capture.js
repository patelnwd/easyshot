import { captureBoost, checkSize, fullHD, pixels, tiles } from './geometry.js'
import { prepare, runStep } from './target.js'

const api = globalThis.browser ?? chrome
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

function resize(canvas, width, height) {
  checkSize(width, height)
  canvas.width = width
  canvas.height = height
  return canvas.getContext('2d')
}

function verifyViewport(layout, current) {
  if (layout.innerWidth !== current.innerWidth || layout.innerHeight !== current.innerHeight ||
      layout.ratio !== current.ratio) throw new Error('The viewport changed. Try again without resizing or zooming.')
}

async function snapshotOptions(source, layout) {
  const options = { format: 'png' }
  if (!api.runtime.getBrowserInfo) return options

  // Firefox applies page zoom separately to ImageDetails.scale. Visible
  // tab capture also works on pages where scripts cannot measure the DOM.
  const screenRatio = devicePixelRatio / await api.tabs.getZoom()
  if (!layout) {
    const { width, height } = await api.tabs.get(source)
    layout = { width, height, innerWidth: width, innerHeight: height, ratio: screenRatio }
  }
  const boost = captureBoost(layout)
  if (boost > 1) options.scale = screenRatio * boost
  return options
}

export async function captureTab(canvas, { source, mode, delay, signal, expectedUrl }, progress) {
  const { windowId } = await api.tabs.get(source)
  const id = crypto.randomUUID()
  const target = { tabId: source }
  let switched = false
  const onActive = info => {
    if (info.windowId === windowId && info.tabId !== source) switched = true
  }
  api.tabs.onActivated.addListener(onActive)

  async function ensureActive() {
    const [current] = await api.tabs.query({ active: true, windowId })
    signal?.throwIfAborted()
    if (switched || current?.id !== source) {
      const message = 'Capture stopped because the active tab changed.'
      if (signal) throw new DOMException(message, 'AbortError')
      throw new Error(message)
    }
    if (expectedUrl && current.url !== expectedUrl) throw new Error('Page address changed during capture.')
  }

  async function inject(func, args) {
    const [frame] = await api.scripting.executeScript({ target, func, args }).catch(() => [])
    if (frame?.error || !frame?.result) {
      throw new Error('EasyShot cannot access this page. Try “Visible tab” or “Screen or window”.')
    }
    if (frame.result.error) throw new Error(frame.result.error)
    if (frame.result.cancelled) throw new DOMException('Capture cancelled.', 'AbortError')
    return frame.result
  }
  const step = (name, ...args) => inject(runStep, [id, name, ...args])
  const cleanup = () => step('finish').catch(() => {})
  let heartbeat, imageOptions, lastCapture = 0
  async function snapshot(layout, tile = null) {
    // Chrome allows two captures per second. Also give the compositor time
    // to paint after removing the picker or scrolling a lazy-loaded page.
    await wait(Math.max(200, lastCapture + 550 - Date.now()))
    if (layout) verifyViewport(layout, await step('check', tile))
    await ensureActive()
    lastCapture = Date.now()
    const data = await api.tabs.captureVisibleTab(windowId, imageOptions).catch(error => {
      if (/permission|access/i.test(error.message)) {
        throw new Error('Open EasyShot from the toolbar on the page you want to capture, or use “Screen or window”.')
      }
      throw error
    })
    await ensureActive()
    const position = layout && await step('check', tile)
    if (layout) verifyViewport(layout, position)
    const image = await createImageBitmap(await (await fetch(data)).blob())
    return { image, position }
  }

  try {
    await ensureActive()
    if (mode !== 'visible') {
      // A short lease restores the page even if the editor tab is closed.
      heartbeat = setInterval(() => step('refresh').catch(() => {}), 4000)
      window.addEventListener('pagehide', cleanup)
      await inject(prepare, [mode, id])
    }
    for (let seconds = delay; seconds > 0; seconds--) {
      progress('Capturing in ' + seconds + 's')
      await wait(1000)
      await ensureActive()
    }

    const layout = mode === 'visible' ? null : await step('start')
    imageOptions = await snapshotOptions(source, layout)
    if (!layout || !('viewWidth' in layout)) {
      const { image } = await snapshot(layout)
      try {
        const rect = layout ? pixels(layout, image.width / layout.innerWidth, image.height / layout.innerHeight)
          : { x: 0, y: 0, width: image.width, height: image.height }
        resize(canvas, rect.width, rect.height).drawImage(image, -rect.x, -rect.y)
      } finally {
        image.close()
      }
      return
    }

    const plan = tiles(layout)
    let context, scaleX, scaleY
    for (const [index, tile] of plan.entries()) {
      await ensureActive()
      progress('Capturing ' + (index + 1) + ' of ' + plan.length)
      await step('move', tile, index)
      const { image, position } = await snapshot(layout, tile)
      try {
        if (!context) {
          scaleX = image.width / layout.innerWidth
          scaleY = image.height / layout.innerHeight
          context = resize(canvas, Math.round(layout.width * scaleX), Math.round(layout.height * scaleY))
        }
        // Final scrolls can overlap the previous viewport. Copy only the new strip.
        const dst = pixels(tile, scaleX, scaleY)
        // Rounding both rectangles independently at fractional zoom can stretch
        // an entire strip by one pixel. Copy the exact destination pixel count.
        const x = Math.round((layout.x + tile.x - position.left) * scaleX)
        const y = Math.round((layout.y + tile.y - position.top) * scaleY)
        const left = Math.max(0, Math.min(x, image.width - dst.width))
        const top = Math.max(0, Math.min(y, image.height - dst.height))
        context.drawImage(image, left, top, dst.width, dst.height, dst.x, dst.y, dst.width, dst.height)
      } finally {
        image.close()
      }
    }
  } finally {
    clearInterval(heartbeat)
    window.removeEventListener('pagehide', cleanup)
    api.tabs.onActivated.removeListener(onActive)
    if (mode !== 'visible') await cleanup()
  }
}

export async function captureScreen(canvas, { source, delay }, progress) {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Screen sharing is unavailable in this browser.')
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      width: { ideal: Math.max(fullHD.width, screen.width * devicePixelRatio) },
      height: { ideal: Math.max(fullHD.height, screen.height * devicePixelRatio) },
      resizeMode: 'none'
    },
    audio: false, selfBrowserSurface: 'exclude'
  })
  const video = document.createElement('video')
  let timeout
  try {
    video.muted = true
    video.srcObject = stream
    await Promise.race([
      video.play(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('No video frame received. Choose another window.')), 10000)
      })
    ])
    // Get the editor out of the way before sampling the screen.
    await api.tabs.update(source, { active: true }).catch(() => {})
    progress('Preparing screenshot…')
    await wait(650 + delay * 1000)
    if (!stream.active || video.readyState < 2) throw new Error('Sharing ended before the screenshot was ready.')
    resize(canvas, video.videoWidth, video.videoHeight).drawImage(video, 0, 0)
  } finally {
    clearTimeout(timeout)
    stream.getTracks().forEach(track => track.stop())
    video.srcObject = null
  }
}
