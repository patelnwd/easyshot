import { captureScreen, captureTab } from './capture.js'
import { fitFullHD, fullHD, rectangle } from './geometry.js'
import { api, defaults, setupPdfLayout } from './actions.js'
import { encode, pdf, pdfPages } from './export.js'
import { download } from './save.js'

const settings = await api.storage.local.get(defaults)
const $ = selector => document.querySelector(selector)
const canvas = $('canvas')
const resolution = $('#resolution')
const zoom = $('#zoom')
const pdfLayout = $('#pdfLayout')
const params = new URLSearchParams(location.hash.slice(1))
const options = {
  mode: params.get('mode'),
  source: Number(params.get('source')),
  delay: Number(params.get('delay') ?? settings.delay)
}
const self = await api.tabs.getCurrent()
const screenMode = options.mode === 'screen'
const history = []
let original, bounds, anchor, selection
let noticeTimeout

function progress(text) {
  document.title = text + ' · EasyShot'
  $('#heading').textContent = text
}

function notice(text, persistent = false) {
  clearTimeout(noticeTimeout)
  $('#status').textContent = text
  if (!persistent) noticeTimeout = setTimeout(() => { $('#status').textContent = '' }, 4000)
}

// Cropping always uses the original pixels, even after switching output sizes.
function frame() {
  if (resolution.value === 'hd' && !resolution.disabled) {
    return { ...fullHD, content: fitFullHD(canvas) }
  }
  const { width, height } = canvas
  return { width, height, content: { x: 0, y: 0, width, height } }
}

function fit() {
  const main = $('main')
  const margin = parseFloat(getComputedStyle(main).padding) * 2
  const { width, height, content } = frame()
  const fitWidth = Math.min(1, (main.clientWidth - margin) / width)
  const scale = zoom.value === 'actual' ? 1 : zoom.value === 'width' ? fitWidth
    : Math.min(fitWidth, (main.clientHeight - margin) / height)
  $('#image').style.width = width * scale + 'px'
  $('#image').style.height = height * scale + 'px'
  canvas.style.marginLeft = content.x * scale + 'px'
  canvas.style.marginTop = content.y * scale + 'px'
  canvas.style.width = content.width * scale + 'px'
  canvas.style.height = content.height * scale + 'px'
  $('#size').textContent = width + ' × ' + height + ' px'
  const outputScale = Math.min(width / canvas.width, height / canvas.height)
  if (outputScale < 1) $('#size').textContent += ' · Reduced to ' + Math.round(100 * outputScale) + '%'
}

resolution.onchange = fit

zoom.onchange = () => {
  fit()
  drawSelection()
}

function drawSelection() {
  const box = $('#selection')
  box.hidden = !selection
  if (!selection) return
  const scale = canvas.getBoundingClientRect().width / canvas.width
  for (const [style, key] of Object.entries({ left: 'x', top: 'y', width: 'width', height: 'height' })) {
    box.style[style] = selection[key] * scale + 'px'
  }
}

function cropping(enabled) {
  selection = anchor = null
  drawSelection()
  canvas.classList.toggle('cropping', enabled)
  $('#crop span').textContent = enabled ? 'Apply crop' : 'Crop'
  $('#crop').disabled = enabled
  $('#cancel').hidden = !enabled
  $('#undo').disabled = enabled || !history.length
  resolution.disabled = enabled
  pdfLayout.disabled = enabled
  for (const action of $('#actions').children) action.disabled = enabled
  clearTimeout(noticeTimeout)
  $('#status').textContent = enabled ? 'Drag on the image to select an area. Esc cancels.' : ''
  fit()
}

function render(rect) {
  bounds = rect
  canvas.width = rect.width
  canvas.height = rect.height
  canvas.getContext('2d').drawImage(original, -rect.x, -rect.y)
  cropping(false)
}

$('#crop').onclick = async () => {
  if (!selection) return cropping(true)
  original ??= await createImageBitmap(canvas)
  history.push(bounds)
  render({ ...selection, x: bounds.x + selection.x, y: bounds.y + selection.y })
}
$('#undo').onclick = () => render(history.pop())
$('#cancel').onclick = () => cropping(false)
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && canvas.classList.contains('cropping')) cropping(false)
})

function point(event) {
  const rect = canvas.getBoundingClientRect()
  return {
    x: Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * canvas.width),
    y: Math.round(Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) * canvas.height)
  }
}
canvas.onpointerdown = event => {
  if (!canvas.classList.contains('cropping') || event.button !== 0) return
  canvas.setPointerCapture(event.pointerId)
  anchor = point(event)
  selection = null
  $('#crop').disabled = true
  drawSelection()
}
canvas.onpointermove = event => {
  if (!anchor) return
  selection = rectangle(anchor, point(event))
  drawSelection()
}
canvas.onpointerup = event => {
  if (!anchor) return
  selection = rectangle(anchor, point(event))
  anchor = null
  $('#crop').disabled = !selection.width || !selection.height
  drawSelection()
}

function outputCanvas() {
  const { width, height, content } = frame()
  if (width === canvas.width && height === canvas.height) return canvas
  const output = document.createElement('canvas')
  output.width = width
  output.height = height
  const context = output.getContext('2d')
  context.fillStyle = 'white'
  context.fillRect(0, 0, width, height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(canvas, content.x, content.y, content.width, content.height)
  return output
}

$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': encode(outputCanvas(), 'png') })])
    notice('Copied to clipboard')
  } catch {
    notice('Clipboard access failed. Download the image instead.')
  }
}

$('#save').onclick = async () => {
  let file
  // PDF encoding reads the canvas in strips. Keep it stable until the last strip.
  $('#crop').disabled = $('#undo').disabled = $('#save').disabled = true
  try {
    const format = $('#format').value
    const output = outputCanvas()
    file = format === 'pdf' ? pdf(await pdfPages(output, pdfLayout.value)) : await encode(output, format)
  } catch {
    return notice('Could not encode this image. Try a smaller crop.')
  } finally {
    $('#crop').disabled = $('#save').disabled = false
    $('#undo').disabled = !history.length
  }
  try {
    const message = await download(file, api)
    notice(message ?? '')
  } catch (error) {
    notice(error.message, true)
  }
}

async function run() {
  $('#share').hidden = true
  try {
    await (screenMode ? captureScreen : captureTab)(canvas, options, progress)
    document.title = 'Screenshot · EasyShot'
    $('#message').hidden = true
    for (const el of document.querySelectorAll('#tools, #actions, #image, footer')) el.hidden = false
    bounds = { x: 0, y: 0, width: canvas.width, height: canvas.height }
    $('#format').value = settings.format
    setupPdfLayout(pdfLayout, settings.pdfLayout, $('#format'))
    // Never silently shrink a long page, including quick saves with a saved HD preference.
    const fitsHD = canvas.width <= fullHD.width && canvas.height <= fullHD.height
    resolution.value = settings.resolution === 'hd' && fitsHD ? 'hd' : 'original'
    zoom.value = canvas.height > canvas.width && resolution.value === 'original' ? 'width' : 'fit'
    fit()
    new ResizeObserver(() => { fit(); drawSelection() }).observe($('main'))
  } catch (error) {
    if (error.name === 'AbortError' && !screenMode) return window.close()
    progress('Capture stopped')
    $('#detail').textContent = error.name === 'NotAllowedError' ? 'Screen sharing was cancelled or blocked.'
      : error.message
    $('#share').hidden = !screenMode
    $('#close').hidden = screenMode
  }
  const [active] = await api.tabs.query({ active: true, currentWindow: true })
  if (active?.id === options.source) await api.tabs.update(self.id, { active: true })
  if (params.has('quick') && !$('#image').hidden) $('#save').click()
}

$('#close').onclick = () => window.close()
if (screenMode) {
  progress('Screen or window')
  $('#detail').textContent = 'Choose what to share in the browser picker. EasyShot takes one screenshot' +
    (options.delay ? ' after ' + options.delay + ' seconds' : '') + ' and stops sharing automatically.'
  $('#share').hidden = false
  $('#share').onclick = run
} else {
  await run()
}
