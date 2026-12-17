import { api, launch, menu, releaseBatch, shortcuts } from './actions.js'

const menus = api.contextMenus
const contexts = ['page', 'selection', 'link', 'editable', 'image', 'video', 'audio', 'frame']

async function register() {
  const keys = await shortcuts()
  await menus.removeAll()
  menus.create({ id: 'easyshot', title: 'EasyShot', contexts })
  function add(items, parentId) {
    for (const { id, title, items: children } of items) {
      if (['page', 'tabs', 'advanced'].includes(id)) {
        menus.create({ id: 'before-' + id, parentId, type: 'separator', contexts })
      }
      const label = keys[id] ? title + '    ' + keys[id] : title
      menus.create({ id, title: label, parentId, contexts })
      if (children) add(children, id)
    }
  }
  add(menu, 'easyshot')
}

function initialize() {
  // Recover a temporary permission if the browser quit mid-capture.
  return Promise.all([register(), releaseBatch()])
}
api.runtime.onInstalled.addListener(initialize)
api.runtime.onStartup.addListener(initialize)
api.commands.onChanged?.addListener(register)
api.commands.onCommand.addListener((command, tab) => launch(command, tab))
menus.onClicked.addListener((info, tab) => launch(info.menuItemId, tab))

// If the user closes a running batch, the owner page cannot finish its cleanup.
api.tabs.onRemoved.addListener(id => releaseBatch(id))
