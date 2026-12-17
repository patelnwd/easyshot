import { api, defaults, launch, menu, shortcuts } from './actions.js'

const delay = document.querySelector('#delay')
const main = document.querySelector('main')
const [settings, keys] = await Promise.all([api.storage.local.get(defaults), shortcuts()])
delay.value = settings.delay

const paths = {
  quick: 'M14 2 4 14h7l-1 8 10-12h-7z',
  page: 'M5 3h14v18H5z M9 8h6M9 12h6M9 16h4',
  visible: 'M3 4h18v16H3zM3 9h18M7 6.5h.1',
  area: 'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6M9 12h6M12 9v6',
  tabs: 'M3 15V3h14M7 7h14v14H7zM7 11h14',
  images: 'M3 4h18v16H3zM3 17l5-5 3 3 5-6 5 6M8 8h.1',
  pdf: 'M5 3h10l4 4v14H5zM14 3v5h5M9 13h6M9 17h4',
  urls: 'M3 6h.5M3 12h.5M3 18h.5M8 6h13M8 12h13M8 18h9',
  advanced: 'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z',
  element: 'M5 3l15 10-7 1-4 6z',
  panel: 'M4 3h12v18H4zM20 6v12M8 8h4M8 12h4',
  screen: 'M2 3h20v14H2zM12 17v4M8 21h8',
  options: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z'
}

function render(items, parent) {
  for (const item of items) {
    const { id, title } = item
    const button = document.createElement('button')
    button.dataset.mode = id
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    icon.setAttribute('class', 'icon')
    icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS(icon.namespaceURI, 'path')
    path.setAttribute('d', paths[id])
    icon.append(path)
    button.append(icon, title)
    parent.append(button)
    if (keys[id]) {
      const key = document.createElement('kbd')
      key.textContent = keys[id]
      button.append(key)
    }
    if (item.items) {
      const submenu = document.createElement('div')
      submenu.id = id
      submenu.hidden = true
      parent.append(submenu)
      button.setAttribute('aria-controls', id)
      button.setAttribute('aria-expanded', 'false')
      button.onclick = () => {
        for (const other of main.querySelectorAll('[aria-controls]')) {
          const list = document.getElementById(other.getAttribute('aria-controls'))
          list.hidden = other !== button || !list.hidden
          other.setAttribute('aria-expanded', String(!list.hidden))
        }
      }
      render(item.items, submenu)
    } else {
      button.onclick = async () => {
        try {
          await launch(id, null, delay.value)
          window.close()
        } catch {
          document.querySelector('footer').textContent = 'Could not open EasyShot. Try another tab.'
        }
      }
    }
  }
}
render(menu, main)
