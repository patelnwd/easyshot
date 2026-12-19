export const api = globalThis.browser ?? chrome
export const defaults = {
  delay: '0', format: 'png', resolution: 'original', pdfLayout: 'auto', saveLocation: 'default', subfolder: ''
}

export function setupPdfLayout(select, value, format) {
  select.add(new Option('Auto · split long pages', 'auto'))
  select.add(new Option('Continuous', 'continuous'))
  select.add(new Option('A4 · smart breaks', 'a4'))
  select.add(new Option('US Letter · smart breaks', 'letter'))
  select.value = value
  if (format) {
    const update = () => { select.parentElement.hidden = format.value !== 'pdf' }
    format.addEventListener('change', update)
    update()
  }
}

export const batchAccess = { origins: ['<all_urls>'] }

// Only a temporary grant belongs to a batch. Preserve access the user had
// already given the extension before starting it.
export async function releaseBatch(owner) {
  const { batchOwner } = await api.storage.local.get('batchOwner')
  if (batchOwner === undefined || (owner !== undefined && owner !== batchOwner)) return
  await api.permissions.remove(batchAccess)
  await api.storage.local.remove('batchOwner')
}

export const menu = [
  { id: 'quick', title: 'Quick save entire page' },
  { id: 'page', title: 'Capture entire page' },
  { id: 'visible', title: 'Capture visible part' },
  { id: 'area', title: 'Capture selection' },
  { id: 'tabs', title: 'Capture all tabs and…', items: [
    { id: 'images', title: 'Save images as ZIP…' },
    { id: 'pdf', title: 'Save as PDF…' }
  ] },
  { id: 'urls', title: 'Capture list of URLs…' },
  { id: 'advanced', title: 'Advanced captures', items: [
    { id: 'element', title: 'Pick element' },
    { id: 'panel', title: 'Scrolling panel' },
    { id: 'screen', title: 'Screen or window' }
  ] },
  { id: 'options', title: 'Options…' }
]

export async function shortcuts() {
  const commands = await api.commands.getAll()
  return Object.fromEntries(commands.map(({ name, shortcut }) => [name, shortcut]))
}

export async function launch(action, tab, delay) {
  if (action === 'options') return api.runtime.openOptionsPage()
  if (!tab) [tab] = await api.tabs.query({ active: true, currentWindow: true })
  const batch = ['images', 'pdf', 'urls'].includes(action)
  const mode = action === 'quick' ? 'page' : action
  const params = new URLSearchParams({ mode, source: tab.id })
  if (delay !== undefined) params.set('delay', delay)
  if (action === 'quick') params.set('quick', '1')
  // The source must stay active while the editor assembles a single capture.
  return api.tabs.create({
    url: api.runtime.getURL(batch ? 'batch.html' : 'editor.html') + '#' + params,
    windowId: tab.windowId,
    active: batch || mode === 'screen'
  })
}
