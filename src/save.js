export const downloadAccess = { permissions: ['downloads'] }

export function normalizeFolder(value) {
  const parts = value.trim().replaceAll('\\', '/').split('/')
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw new Error('Enter a relative folder such as EasyShot/Work. Remove empty, . or .. segments.')
    }
    if (part !== part.trim() || /^[.]|[.]$|[<>:"|?*\x00-\x1f]/.test(part) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part)) {
      throw new Error('Use valid folder names without leading or trailing dots or spaces.')
    }
  }
  return parts.join('/')
}

// Directory handles need structured cloning, which extension storage cannot provide.
export function savedDirectory(handle) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('easyshot', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('folders')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const read = handle === undefined
      const tx = db.transaction('folders', read ? 'readonly' : 'readwrite')
      db.close()
      const store = tx.objectStore('folders')
      tx.onabort = () => reject(tx.error)
      try {
        let request
        if (read) request = store.get('save')
        else if (handle === null) request = store.delete('save')
        else request = store.put(handle, 'save')
        tx.oncomplete = () => resolve(request.result)
      } catch (error) {
        reject(error)
      }
    }
  })
}

async function writeToFolder(blob, filename) {
  const folder = await savedDirectory()
  const access = { mode: 'readwrite' }
  let permission = await folder?.queryPermission(access)
  if (permission === 'prompt' && navigator.userActivation.isActive) {
    permission = await folder.requestPermission(access)
  }
  if (permission !== 'granted') {
    throw new Error('Folder access expired. Choose the folder again in Options, then retry.')
  }
  try {
    // Direct writes lack the browser download manager's duplicate-name handling.
    const file = await folder.getFileHandle(filename, { create: true })
    const stream = await file.createWritable()
    await stream.write(blob)
    await stream.close()
    return 'Saved to ' + folder.name
  } catch {
    throw new Error('Could not write to the selected folder. Check the save location in Options.')
  }
}

export async function download(blob, api) {
  // Read on each save so a location change applies to already-open previews.
  const { saveLocation, subfolder } = await api.storage.local.get({ saveLocation: 'default', subfolder: '' })
  const timestamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-')
  const suffix = saveLocation === 'directory' ? '-' + crypto.randomUUID() : ''
  const filename = 'EasyShot-' + timestamp + suffix + '.' + blob.type.split('/')[1]
  if (saveLocation === 'directory') return writeToFolder(blob, filename)

  const url = URL.createObjectURL(blob)
  try {
    if (saveLocation === 'default') {
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
      return
    }
    if (!await api.permissions.contains(downloadAccess)) {
      throw new Error('Downloads permission is missing. Save your location again in Options.')
    }
    const ask = saveLocation === 'ask'
    const path = ask ? filename : normalizeFolder(subfolder) + '/' + filename
    try {
      await api.downloads.download({ url, filename: path, saveAs: ask, conflictAction: 'uniquify' })
    } catch (error) {
      if (/cancel/i.test(error.message)) return 'Save cancelled'
      throw new Error('Download failed. Check the save location in Options.')
    }
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}
