import { api, batchAccess, defaults, menu, shortcuts } from './actions.js'

const form = document.querySelector('form')
const status = document.querySelector('[role=status]')
function show(settings) {
  for (const key of Object.keys(defaults)) form.elements[key].value = settings[key]
}
show(await api.storage.local.get(defaults))
form.onsubmit = async event => {
  event.preventDefault()
  await api.storage.local.set(Object.fromEntries(new FormData(form)))
  status.textContent = 'Options saved'
}
form.onchange = () => { status.textContent = '' }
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
