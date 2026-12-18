import test from 'node:test'
import assert from 'node:assert/strict'
import { download, normalizeFolder } from '../src/save.js'

test('nested download folders are portable and relative', () => {
  assert.equal(normalizeFolder('  My Shots\\Travel  '), 'My Shots/Travel')
  assert.equal(normalizeFolder('काम/2026'), 'काम/2026')
  for (const invalid of ['', '/tmp', 'C:\\Temp', 'a//b', 'a/', '..', 'foo/../bar', './test',
    'a/.hidden', 'screens.', 'bad*name', 'a/NUL.jpg', 'drive:folder', 'A/ b']) {
    assert.throws(() => normalizeFolder(invalid), invalid)
  }
})

function fakeApi(settings, allowed = true) {
  const calls = []
  const api = {
    storage: { local: { get: async () => settings } },
    permissions: { contains: async () => allowed },
    downloads: { download: async options => { calls.push(options) } }
  }
  return { api, calls }
}

test('custom save locations cover images, PDFs and batch archives', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const settings = { saveLocation: 'subfolder', subfolder: 'Shots/Work' }
  const { api, calls } = fakeApi(settings)
  for (const type of ['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'application/zip']) {
    await download(new Blob(['data'], { type }), api)
    const options = calls.at(-1)
    assert.ok(options.filename.startsWith('Shots/Work/EasyShot-'))
    assert.ok(options.filename.endsWith('.' + type.split('/')[1]))
    assert.equal(options.saveAs, false)
    assert.equal(options.conflictAction, 'uniquify')
  }
  settings.saveLocation = 'ask'
  await download(new Blob(['data'], { type: 'image/png' }), api)
  assert.equal(calls.at(-1).saveAs, true)
  assert.match(calls.at(-1).filename, /^EasyShot-.*\.png$/)
  t.mock.timers.tick(30000)
})

test('revoked access, invalid paths and cancellation never trigger a fallback save', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const file = new Blob(['data'], { type: 'image/png' })
  const revoked = fakeApi({ saveLocation: 'ask' }, false)
  await assert.rejects(download(file, revoked.api), /permission/)
  assert.equal(revoked.calls.length, 0)
  const invalid = fakeApi({ saveLocation: 'subfolder', subfolder: '../' })
  await assert.rejects(download(file, invalid.api), /relative folder/)
  assert.equal(invalid.calls.length, 0)
  const { api } = fakeApi({ saveLocation: 'ask' })
  api.downloads.download = async () => { throw new Error('USER_CANCELED') }
  assert.equal(await download(file, api), 'Save cancelled')
  t.mock.timers.tick(30000)
})
