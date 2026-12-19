import { api, batchAccess, defaults, releaseBatch, setupPdfLayout } from './actions.js'
import { captureTab } from './capture.js'
import { encode, pdf, pdfPages, zip } from './export.js'
import { download } from './save.js'
import { parseList, webAddress } from './urls.js'

const $ = selector => document.querySelector(selector)
const params = new URLSearchParams(location.hash.slice(1))
const mode = params.get('mode')
const fromList = mode === 'urls'
const self = await api.tabs.getCurrent()
const settings = await api.storage.local.get(defaults)
const status = $('[role=status]')
const progress = $('progress')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
let controller, result, temporary
// A reload interrupts the owner tab without firing tabs.onRemoved.
await releaseBatch(self.id)
window.addEventListener('pagehide', () => {
  if (temporary) api.tabs.remove(temporary.id).catch(() => {})
})

if (fromList) {
  $('#title').textContent = 'Capture list of URLs'
  $('#intro').textContent = 'EasyShot visits each address in a temporary tab and closes it after capture.'
  $('#list').hidden = false
  $('#urls').focus()
}
$('#output').value = mode === 'pdf' ? 'pdf' : mode === 'images' && settings.format === 'pdf' ? 'png' : settings.format
$('#delay').value = params.get('delay') ?? settings.delay
setupPdfLayout($('#pdfLayout'), settings.pdfLayout, $('#output'))

function report(message) {
  status.textContent = message
  document.title = message + ' · EasyShot'
}

async function waitForPage(id, signal) {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    const tab = await api.tabs.get(id)
    if (!tab.active || tab.windowId !== self.windowId) throw new DOMException('Tab changed', 'AbortError')
    // Firefox may report the new tab as complete before the first navigation.
    if (tab.status === 'complete' && !tab.pendingUrl && webAddress(tab.url)) return tab
    await pause(250)
  }
  throw new Error('The page did not finish loading in 30 seconds.')
}

async function capturePages(targets, signal) {
  const format = $('#output').value
  const delay = Number($('#delay').value)
  const canvas = document.createElement('canvas')
  const images = []
  let stopped = false
  progress.max = targets.length
  progress.value = 0
  progress.hidden = false
  for (const [index, target] of targets.entries()) {
    const row = document.createElement('li')
    const label = new URL(target.url).hostname
    row.textContent = label
    $('ol').append(row)
    const update = message => report((index + 1) + ' / ' + targets.length + ' · ' + message)
    try {
      signal.throwIfAborted()
      update('Loading page…')
      if (fromList) {
        temporary = await api.tabs.create({ url: target.url, active: true, windowId: self.windowId })
      } else {
        const current = await api.tabs.get(target.id)
        if (current.windowId !== self.windowId || current.url !== target.url) throw new Error('Tab moved or changed.')
        await api.tabs.update(target.id, { active: true })
      }
      const tab = await waitForPage(temporary?.id ?? target.id, signal)
      const source = tab.id
      await captureTab(canvas, { source, mode: 'page', delay, signal, expectedUrl: tab.url }, update)
      if (format === 'pdf') {
        const pages = await pdfPages(canvas, $('#pdfLayout').value)
        images.push(pages)
        row.textContent = label + ' · ' + pages.length + (pages.length === 1 ? ' PDF page' : ' PDF pages')
      } else {
        images.push({ blob: await encode(canvas, format) })
        row.textContent = label + ' · Image ' + images.length
      }
    } catch (error) {
      if (error.name === 'AbortError' || signal.aborted) {
        stopped = true
        row.textContent = label + ' · Stopped'
        break
      }
      row.className = 'failed'
      row.textContent = label + ' · ' + error.message
    } finally {
      canvas.width = canvas.height = 1
      if (temporary) {
        await api.tabs.remove(temporary.id).catch(() => {})
        temporary = null
      }
    }
    progress.value = index + 1
    // Keep consecutive single-tile pages within Chrome's capture quota.
    if (index + 1 < targets.length) await pause(550)
  }

  const summary = (stopped ? 'Stopped. ' : '') + images.length + ' of ' + targets.length + ' pages captured.'
  if (images.length) {
    report('Preparing download…')
    result = format === 'pdf' ? pdf(images.flat()) : await zip(images)
    $('#download').hidden = false
  }
  report(summary)
  if (!stopped) await api.tabs.update(self.id, { active: true })
}

async function run(targets, grantedForJob) {
  const signal = controller.signal
  try {
    if (grantedForJob) await api.storage.local.set({ batchOwner: self.id })
    if (!fromList) {
      targets = (await api.tabs.query({ windowId: self.windowId })).filter(tab => webAddress(tab.url))
    }
    if (!targets.length) throw new Error('No eligible web tabs. Open an HTTP or HTTPS page first.')
    await capturePages(targets, signal)
  } finally {
    if (grantedForJob) await releaseBatch(self.id)
  }
}

$('form').onsubmit = async event => {
  event.preventDefault()
  if (controller) return
  controller = new AbortController()
  try {
    const targets = fromList ? parseList($('#urls').value) : []
    $('#start').disabled = true
    // The permission prompt must follow a user action without any intervening await.
    const accessBeforeRequest = api.permissions.contains(batchAccess)
    const allowed = await api.permissions.request(batchAccess)
    const hadAccess = await accessBeforeRequest
    if (!allowed) throw new Error('Batch access declined. You can still capture individual tabs.')
    await navigator.locks.request('easyshot-batch', { ifAvailable: true }, async lock => {
      if (!lock) throw new Error('Another batch is running. Wait for it to finish.')
      $('fieldset').disabled = true
      $('#start').hidden = true
      $('#download').hidden = true
      $('#stop').hidden = false
      $('ol').replaceChildren()
      result = null
      await run(targets, !hadAccess)
    })
  } catch (error) {
    report(error.message)
  } finally {
    controller = null
    $('fieldset').disabled = false
    $('#start').hidden = $('#start').disabled = false
    $('#stop').hidden = progress.hidden = true
  }
}
$('#stop').onclick = () => controller?.abort()
$('#download').onclick = async () => {
  try {
    const message = await download(result, api)
    report(message || 'Download started')
  } catch (error) {
    report(error.message)
  }
}
