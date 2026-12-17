import test from 'node:test'
import assert from 'node:assert/strict'
import { pdf, zip } from '../src/export.js'
import { parseList, webAddress } from '../src/urls.js'

test('list input keeps order and only accepts HTTP(S) web addresses', () => {
  assert.deepEqual(parseList(' https://example.org/one \r\n\nhttp://localhost:3000/'), [
    { url: 'https://example.org/one' }, { url: 'http://localhost:3000/' }
  ])
  assert.throws(() => parseList('https://example.org\nfile:///private'), /Line 2/)
  assert.throws(() => parseList('  '), /at least one/)
  for (const url of ['javascript:alert(1)', 'about:config', 'data:,x', 'https://user:pass@site.test/']) {
    assert.equal(webAddress(url), undefined)
  }
})

test('PDF page order, size, xref table and binary streams are preserved', async () => {
  const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' })
  const file = pdf([{ width: 800, height: 600, blob }, { width: 2000, height: 30000, blob }])
  const contents = Buffer.from(await file.arrayBuffer()).toString('latin1')
  assert.equal(file.type, 'application/pdf')
  assert.match(contents, /\/Count 2 \/Kids \[3 0 R 6 0 R\]/)
  assert.match(contents, /MediaBox \[0 0 600.000 450.000\]/)
  assert.match(contents, /MediaBox \[0 0 960.000 14400.000\]/)
  const start = Number(contents.match(/startxref\n(\d+)/)[1])
  assert.equal(contents.slice(start, start + 4), 'xref')
  const entries = contents.slice(start).split('\n').slice(3, 11)
  entries.forEach((entry, index) => {
    const offset = Number(entry.slice(0, 10))
    assert.ok(contents.startsWith((index + 1) + ' 0 obj', offset))
  })
})

test('stored ZIP image entries have valid checksums, names and offsets', async () => {
  const blob = new Blob(['123456789'], { type: 'image/png' })
  const archive = await zip([{ blob }, { blob }])
  const bytes = Buffer.from(await archive.arrayBuffer())
  assert.equal(archive.type, 'application/zip')
  const end = bytes.length - 22
  assert.equal(bytes.readUInt32LE(end), 0x06054b50)
  assert.equal(bytes.readUInt16LE(end + 10), 2)
  let central = bytes.readUInt32LE(end + 16)
  for (const name of ['EasyShot-001.png', 'EasyShot-002.png']) {
    assert.equal(bytes.readUInt32LE(central), 0x02014b50)
    const local = bytes.readUInt32LE(central + 42)
    assert.equal(bytes.readUInt32LE(local), 0x04034b50)
    assert.equal(bytes.readUInt32LE(local + 14), 0xcbf43926)
    assert.equal(bytes.subarray(local + 30, local + 30 + name.length).toString(), name)
    central += 46 + name.length
  }
  assert.equal(central, end)
})
