// Runs in the isolated extension world of the source document. Keep all
// dependencies inside this function so scripting.executeScript can serialize it.
export async function prepare(mode, id) {
  if (globalThis.easyShotSession) return { error: 'A capture is already in progress on this tab.' }
  const controller = new AbortController()
  const { signal } = controller
  const undo = []
  let overlay, timeout, resolveSelection, panel, selection, layout
  const root = document.scrollingElement
  const viewport = () => ({ innerWidth, innerHeight, ratio: devicePixelRatio })
  const listen = (type, handler) => window.addEventListener(type, handler, { capture: true, passive: false, signal })

  function finish() {
    if (signal.aborted) return
    controller.abort()
    clearTimeout(timeout)
    overlay?.remove()
    resolveSelection?.(null)
    for (const reset of undo.reverse()) reset()
    delete globalThis.easyShotSession
  }

  function refresh() {
    clearTimeout(timeout)
    timeout = setTimeout(finish, 15000)
  }

  globalThis.easyShotSession = { id, finish, refresh, move, start, check }
  refresh()
  listen('pagehide', finish)
  listen('visibilitychange', () => { if (document.hidden) finish() })
  listen('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      finish()
    }
  })

  function findPanel(node) {
    for (let el = node; el && el !== root; el = el.parentElement) {
      const style = getComputedStyle(el)
      const canScroll = value => /^(auto|scroll|overlay)$/.test(value)
      if ((canScroll(style.overflowY) && el.scrollHeight > el.clientHeight) ||
          (canScroll(style.overflowX) && el.scrollWidth > el.clientWidth)) return el
    }
  }

  function choose() {
    overlay = document.createElement('div')
    overlay.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;cursor:crosshair!important;pointer-events:auto!important;touch-action:none!important'
    const shadow = overlay.attachShadow({ mode: 'closed' })
    const box = document.createElement('div')
    const hint = document.createElement('div')
    box.style.cssText = 'position:absolute;pointer-events:none;outline:2px solid #665bff;box-shadow:0 0 0 200vmax #0a0d2c66'
    hint.style.cssText = 'position:absolute;pointer-events:none;top:18px;left:50%;transform:translateX(-50%);padding:10px 16px;border-radius:12px;background:#191a36;color:white;font:600 14px system-ui;text-align:center;box-shadow:0 3px 16px #0003'
    const prompt = {
      area: 'Drag to select an area', panel: 'Click inside a scrolling panel', element: 'Click an element'
    }[mode]
    const guide = message => { hint.textContent = message + '   ·   Esc to cancel' }
    guide(prompt)
    shadow.append(box, hint)
    document.documentElement.append(overlay)
    let anchor, rect

    function update(event) {
      const x = Math.max(0, Math.min(innerWidth, event.clientX))
      const y = Math.max(0, Math.min(innerHeight, event.clientY))
      if (mode === 'area') {
        if (!anchor) return
        rect = {
          x: Math.min(x, anchor.x), y: Math.min(y, anchor.y),
          width: Math.abs(x - anchor.x), height: Math.abs(y - anchor.y)
        }
      } else {
        const node = document.elementsFromPoint(x, y).find(el => el !== overlay)
        panel = mode === 'panel' ? findPanel(node) : undefined
        const bounds = (mode === 'panel' ? panel : node)?.getBoundingClientRect()
        rect = null
        if (bounds) {
          const left = Math.max(0, bounds.left)
          const top = Math.max(0, bounds.top)
          rect = {
            x: left, y: top, width: Math.min(innerWidth, bounds.right) - left,
            height: Math.min(innerHeight, bounds.bottom) - top
          }
        }
      }
      box.hidden = !rect
      if (!rect) return guide(prompt)
      Object.assign(box.style, {
        left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px'
      })
      guide(Math.round(panel?.scrollWidth ?? rect.width) + ' × ' + Math.round(panel?.scrollHeight ?? rect.height))
      hint.style.top = y < 80 ? 'auto' : '18px'
      hint.style.bottom = y < 80 ? '18px' : 'auto'
    }

    return new Promise(resolve => {
      resolveSelection = resolve
      const intercept = handler => event => {
        if (!overlay.isConnected) return
        event.preventDefault()
        event.stopImmediatePropagation()
        handler(event)
      }
      listen('pointermove', intercept(update))
      listen('pointerdown', intercept(event => {
        if (event.button !== 0) return
        overlay.setPointerCapture(event.pointerId)
        anchor = { x: event.clientX, y: event.clientY }
        update(event)
      }))
      listen('pointerup', intercept(event => {
        if (!anchor || event.button !== 0) return
        update(event)
        anchor = null
        if (!rect || rect.width < 2 || rect.height < 2) return guide(prompt)
        // Keep the overlay until the synthetic click has been swallowed.
        setTimeout(() => {
          overlay.remove()
          resolve(rect)
        }, 0)
      }))
      listen('click', intercept(() => {}))
      listen('contextmenu', intercept(finish))
      listen('wheel', intercept(() => {}))
    })
  }

  function change(el, property, value) {
    const hadStyle = el.hasAttribute('style')
    const previous = el.style.getPropertyValue(property)
    const priority = el.style.getPropertyPriority(property)
    undo.push(() => {
      el.style.setProperty(property, previous, priority)
      if (!hadStyle && el.getAttribute('style') === '') el.removeAttribute('style')
    })
    el.style.setProperty(property, value, 'important')
  }

  const fixed = []
  async function start() {
    // Measure and stitch with the same fonts. A stalled font must not block capture.
    if (document.fonts.status === 'loading') {
      await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 2000))])
      if (signal.aborted) return { cancelled: true }
    }
    const scrolling = mode === 'page' || mode === 'panel'
    if (!scrolling) return { ...viewport(), ...selection }
    const target = panel ?? root
    const original = { left: target.scrollLeft, top: target.scrollTop, behavior: 'instant' }
    undo.push(() => target.scrollTo(original))
    change(target, 'scroll-snap-type', 'none')
    change(target, 'overflow-anchor', 'none')
    const viewWidth = panel ? panel.clientWidth : document.documentElement.clientWidth
    const viewHeight = panel ? panel.clientHeight : document.documentElement.clientHeight
    const bounds = panel?.getBoundingClientRect()
    const x = panel ? bounds.left + panel.clientLeft : document.documentElement.clientLeft
    const y = panel ? bounds.top + panel.clientTop : 0
    if (x < 0 || y < 0 || x + viewWidth > innerWidth + 0.5 || y + viewHeight > innerHeight + 0.5) {
      return { error: 'Bring the whole panel into view or zoom out, then try again.' }
    }
    layout = {
      ...viewport(), x, y, viewWidth, viewHeight,
      width: Math.max(viewWidth, target.scrollWidth), height: Math.max(viewHeight, target.scrollHeight),
      rtl: getComputedStyle(target).direction === 'rtl'
    }
    // Leave sticky items in normal flow and show fixed controls once.
    const sticky = []
    for (const el of target.querySelectorAll('*')) {
      if (!el.style) continue
      const position = getComputedStyle(el).position
      if (position === 'sticky') sticky.push(el)
      if (position === 'fixed' && !panel) fixed.push(el)
    }
    for (const el of sticky) {
      change(el, 'position', 'relative')
      for (const edge of ['top', 'bottom', 'left', 'right']) change(el, edge, 'auto')
    }
    return layout
  }

  function move(tile, index) {
    if (index === 1) for (const el of fixed) change(el, 'opacity', '0')
    const left = tile.left - (layout.rtl ? layout.width - layout.viewWidth : 0)
    const target = panel ?? root
    target.scrollTo({ left, top: tile.top, behavior: 'instant' })
  }

  function check(tile) {
    if (!tile) return viewport()
    const target = panel ?? root
    const left = target.scrollLeft + (layout.rtl ? layout.width - layout.viewWidth : 0)
    if (!target.isConnected || Math.abs(left - tile.left) > 1 || Math.abs(target.scrollTop - tile.top) > 1 ||
        (panel && (Math.abs(panel.getBoundingClientRect().top + panel.clientTop - layout.y) > 1 ||
                   Math.abs(panel.getBoundingClientRect().left + panel.clientLeft - layout.x) > 1))) {
      return { error: 'The page moved during capture. Keep it still and try again.' }
    }
    return { ...viewport(), left, top: target.scrollTop }
  }

  try {
    if (mode !== 'page') selection = await choose()
    return { cancelled: signal.aborted }
  } catch (error) {
    finish()
    return { error: error.message }
  }
}

export function runStep(id, step, ...args) {
  const session = globalThis.easyShotSession
  if (session?.id !== id) return { cancelled: true }
  session.refresh()
  return session[step](...args) ?? {}
}
