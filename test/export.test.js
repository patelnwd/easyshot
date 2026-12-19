import test from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import { pdf, pdfPages, zip } from '../src/export.js'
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

test('PDF preserves RGB samples and composites transparency on white', async () => {
  const data = new Uint8ClampedArray([0, 0, 0, 255, 17, 33, 245, 255, 0, 255, 0, 128, 0, 0, 0, 0])
  const [image] = await pdfPages({ width: 4, height: 1, getContext: () => ({ getImageData: () => ({ data }) }) }, 'auto')
  const bytes = Buffer.from(await image.blob.arrayBuffer())
  assert.deepEqual([...inflateSync(bytes)], [0, 0, 0, 17, 33, 245, 127, 255, 127, 255, 255, 255])
  const document = Buffer.from(await pdf([image]).arrayBuffer())
  assert.ok(document.includes(Buffer.concat([Buffer.from('stream\n'), bytes, Buffer.from('\nendstream')])))
})

test('smart PDF breaks keep lines together on light and dark pages and preserve all rows', async () => {
  for (const background of [0, 255]) {
    const width = 100, height = 2310
    const context = {
      getImageData(x, y, w, h) {
        assert.ok(x === 0 && w === width && y >= 0 && y + h <= height)
        const data = new Uint8ClampedArray(w * h * 4).fill(255)
        for (let row = 0; row < h; row++) {
          const line = row + y
          for (let col = 0; col < w; col++) {
            const i = (row * w + col) * 4
            data[i] = line >> 8
            data[i + 1] = line & 255
            data[i + 2] = line >= 1000 && line < 1030 && col % 2 ? 255 - background : background
          }
        }
        return { data }
      }
    }
    const canvas = { width, height, getContext: () => context }
    const pages = await pdfPages(canvas, 'letter')
    assert.deepEqual(pages.map(page => page.height), [999, 1008, 303])
    let row = 0
    for (const page of pages) {
      const rgb = inflateSync(Buffer.from(await page.blob.arrayBuffer()))
      for (let i = 0; i < rgb.length; i += 3 * width) assert.equal(rgb.readUInt16BE(i), row++)
    }
    assert.equal(row, height)
    const doc = await pdf(pages).text()
    assert.equal(doc.match(/MediaBox \[0 0 612 792\]/g).length, 3)
    assert.doesNotMatch(doc, /OpenAction/)
    assert.equal((await pdfPages(canvas, 'continuous')).length, 1)
  }
})

test('PDF page order, size, xref table and binary streams are preserved', async () => {
  const blob = new Blob([new Uint8Array([0xff, 0x00, 0x80])])
  const file = pdf([{ width: 800, height: 600, blob }, { width: 2000, height: 30000, blob }])
  const contents = Buffer.from(await file.arrayBuffer()).toString('latin1')
  assert.equal(file.type, 'application/pdf')
  assert.equal(contents.match(/\/Filter \/FlateDecode/g).length, 2)
  assert.doesNotMatch(contents, /DCTDecode/)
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
