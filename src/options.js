import { api, batchAccess, defaults, menu, setupPdfLayout, shortcuts } from './actions.js'
import { downloadAccess, normalizeFolder, savedDirectory } from './save.js'

const form = document.querySelector('form')
const status = document.querySelector('[role=status]')
const destination = form.elements.saveLocation
const subfolder = form.elements.subfolder
const choose = document.querySelector('#choose')
const settings = await api.storage.local.get(defaults)
if (settings.resolution === 'auto') settings.resolution = 'original'
setupPdfLayout(form.elements.pdfLayout, settings.pdfLayout)
let folder
if (!window.showDirectoryPicker) {
  destination.querySelector('[value=directory]').remove()
  if (settings.saveLocation === 'directory') settings.saveLocation = 'default'
} else if (settings.saveLocation === 'directory') {
  try {
    folder = await savedDirectory()
  } catch {
    status.textContent = 'Could not load your saved folder. Choose a folder again.'
  }
}

function updateLocation() {
  const mode = destination.value
  document.querySelector('#directory').hidden = mode !== 'directory'
  document.querySelector('#folderName').textContent = folder?.name ?? 'No folder selected'
  subfolder.disabled = mode !== 'subfolder'
  document.querySelector('#subfolder').hidden = subfolder.disabled
  document.querySelector('#saveHint').textContent = {
    default: 'Use your browser’s download settings.',
    directory: 'Choose a folder and allow EasyShot to save files there.',
    subfolder: 'Use / for nested folders. EasyShot needs downloads permission to save here.',
    ask: 'Choose a location for each file, including quick saves. Requires downloads permission.'
  }[mode]
}
destination.onchange = updateLocation
choose.onclick = async () => {
  try {
    folder = await window.showDirectoryPicker({ mode: 'readwrite' })
    updateLocation()
    status.textContent = 'Select Save options to use this folder.'
  } catch (error) {
    if (error.name !== 'AbortError') status.textContent = 'Could not open the folder. Try another location.'
  }
}

function show(settings) {
  for (const key of Object.keys(defaults)) form.elements[key].value = settings[key]
  updateLocation()
}
show(settings)
form.onsubmit = async event => {
  event.preventDefault()
  const next = Object.fromEntries(new FormData(form))
  const mode = next.saveLocation
  const needsDownloads = mode === 'subfolder' || mode === 'ask'
  try {
    next.subfolder = mode === 'subfolder' ? normalizeFolder(next.subfolder) : ''
    if (mode === 'directory' && !folder) {
      choose.focus()
      throw new Error('Choose a folder before saving.')
    }
    if (needsDownloads && !await api.permissions.request(downloadAccess)) {
      throw new Error('Downloads permission declined. Your previous settings are unchanged.')
    }
    if (mode === 'directory') await savedDirectory(folder)
    await api.storage.local.set(next)
    if (mode !== 'directory' && folder) {
      await savedDirectory(null)
      folder = undefined
    }
    if (!needsDownloads && await api.permissions.contains(downloadAccess)) {
      await api.permissions.remove(downloadAccess)
    }
    show(next)
    status.textContent = 'Options saved'
  } catch (error) {
    status.textContent = error.message
  }
}
form.oninput = () => { status.textContent = '' }
form.onreset = event => {
  event.preventDefault()
  show(defaults)
  form.requestSubmit()
}

const keys = await shortcuts()
for (const { id, title } of menu.filter(item => item.id in keys)) {
  const row = document.createElement('div')
  row.className = 'row'
  const key = document.createElement('kbd')
  key.textContent = keys[id] || 'Unassigned'
  row.append(title, key)
  document.querySelector('#commands').append(row)
}
document.querySelector('#instructions').textContent = api.runtime.getBrowserInfo
  ? 'To change shortcuts, open about:addons and choose Manage Extension Shortcuts from the gear menu.'
  : 'You can change these shortcuts in your browser’s Extensions → Keyboard shortcuts.'

const remove = document.querySelector('#remove')
async function updateAccess() {
  const granted = await api.permissions.contains(batchAccess)
  remove.hidden = !granted
  document.querySelector('#access').textContent = granted
    ? 'Access to all sites is currently enabled. Removing it will interrupt any running batch.'
    : 'Batch capture requests access to all sites when you start. EasyShot releases newly granted access after the batch.'
}
remove.onclick = async () => {
  await api.permissions.remove(batchAccess)
  await updateAccess()
}
window.addEventListener('focus', updateAccess)
await updateAccess()
