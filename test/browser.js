import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'

const fixture = `<!doctype html>
<style>
* { margin: 0 }
body { width: 950px; height: 1430px; background: linear-gradient(red 0 500px, lime 500px 1000px, blue 1000px) }
header { position:fixed; background:black; width:100%; height:40px; }
article { position:absolute; left:40px; top:255px; width:120px; height:80px; background:yellow }
section { position:absolute; left:270px; top:255px; width:200px; height:200px; overflow:auto }
div { height:460px; background:linear-gradient(cyan 0 300px, magenta 300px) }
p { position:absolute; left:180px; top:592px; background:white; font:11px/16px sans-serif; color:#163c81 }
</style>
<header></header><article></article><section><div></div></section>
<p>EasyShot · Small text across a scroll boundary 0123456789</p>`
const server = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(fixture)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const path = resolve('dist/chrome')
const id = createHash('sha256').update(path).digest('hex').slice(0, 32)
  .replace(/./g, char => String.fromCharCode(97 + parseInt(char, 16)))
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, viewport: { width: 800, height: 600 },
  args: ['--enable-unsafe-extension-debugging', '--disable-extensions-except=' + path, '--load-extension=' + path]
})
context.setDefaultTimeout(6000)
context.on('page', page => {
  page.on('pageerror', error => console.log('Page error', error.message))
  page.on('console', msg => { if (msg.type() === 'error') console.log(msg.text()) })
})
try {
  const page = context.pages()[0]
  await page.goto('http://127.0.0.1:' + server.address().port)
  const panel = page.locator('section')
  await page.evaluate(() => window.scrollTo(0, 150))
  await panel.evaluate(el => { el.scrollTop = 52 })
  const browserSession = await context.browser().newBrowserCDPSession()
  const { targetInfos } = await browserSession.send('Target.getTargets', { filter: [{type: 'tab'}] })
  const { targetId } = targetInfos[0]
  await browserSession.send('Extensions.triggerAction', { id, targetId })
  async function open(mode) {
    const popup = await context.newPage()
    await popup.goto('chrome-extension://' + id + '/popup.html')
    if (mode === 'visible') await popup.locator('body').screenshot({ path: 'dist/popup.png' })
    await page.bringToFront()
    const opened = context.waitForEvent('page')
    await popup.waitForSelector('[data-mode=quick]')
    await popup.evaluate(mode => {
      const button = document.querySelector('[data-mode=' + mode + ']')
      if (button.parentElement.hidden) document.querySelector('[aria-controls=' + button.parentElement.id + ']').click()
      if (!button.offsetHeight) throw new Error('Menu item unavailable')
      button.click()
    }, mode)
    const editor = await opened
    await editor.waitForLoadState('domcontentloaded')
    return editor
  }
  async function verify(mode, dimensions, samples, interact) {
    const editor = await open(mode)
    if (interact) {
      await page.waitForSelector('html > div')
      await interact()
    }
    await editor.waitForFunction(() => !document.querySelector('#image').hidden ||
      !document.querySelector('#close').hidden, null, { timeout: 20000 })
    const error = await editor.locator('#detail').textContent()
    assert.equal(await editor.locator('#image').isVisible(), true, error)
    const actual = await editor.locator('canvas').evaluate((canvas, points) => [
      [canvas.width, canvas.height],
      ...points.map(([x, y]) => Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data.slice(0,3)))
    ], samples)
    assert.deepEqual(actual, [dimensions, ...samples.map(point => point[2])], mode + ' pixels')
    assert.equal(await page.evaluate(() => scrollY), 150)
    assert.equal(await panel.evaluate(el => el.scrollTop), 52)
    console.log(mode, 'passed')
    return editor
  }
  const pageStyles = () => page.evaluate(() => [document.documentElement, document.querySelector('header')]
    .map(el => el.getAttribute('style')))
  const initialStyles = await pageStyles()
  const red = [255, 0, 0], green = [0, 255, 0], blue = [0, 0, 255], yellow = [255, 255, 0]
  const visible = await verify('visible', [800, 600], [[45, 115, yellow], [0, 590, green]])
  const textPixels = (editor, y) => editor.locator('canvas').evaluate((canvas, y) =>
    Array.from(canvas.getContext('2d').getImageData(180, y, 290, 16).data), y)
  const originalText = await textPixels(visible, 592 - 150)
  assert.ok(originalText.includes(22), 'Small blue text was rendered')
  assert.equal(await visible.locator('#size').textContent(), '800 × 600 px')
  await visible.screenshot({ path: 'dist/editor.png' })
  await visible.locator('#crop').click()
  const rect = await visible.locator('canvas').boundingBox()
  await visible.mouse.move(rect.x + 12, rect.y + 12)
  await visible.mouse.down()
  await visible.mouse.move(rect.x + 130, rect.y + 120)
  await visible.mouse.up()
  await visible.locator('#crop').click()
  assert.ok(await visible.locator('canvas').evaluate(el => el.width < 800 && el.height < 600))
  await visible.locator('#undo').click()
  await visible.locator('#resolution').selectOption('original')
  assert.equal(await visible.locator('#size').textContent(), '800 × 600 px')
  await visible.locator('#resolution').selectOption('hd')
  for (const format of ['png', 'jpeg', 'webp']) {
    await visible.locator('#format').selectOption(format)
    const event = visible.waitForEvent('download', { timeout: 15000 })
    await visible.locator('#save').click()
    const file = await event
    assert.ok(file.suggestedFilename().endsWith('.' + format))
    assert.equal(await file.failure(), null)
    const bytes = await readFile(await file.path())
    const dimensions = await visible.evaluate(async data => {
      const image = await createImageBitmap(await (await fetch(data)).blob())
      return [image.width, image.height]
    }, 'data:image/' + format + ';base64,' + bytes.toString('base64'))
    assert.deepEqual(dimensions, [1920, 1080])
    if (format === 'png') {
      assert.equal(bytes.readUInt32BE(16), 1920)
      assert.equal(bytes.readUInt32BE(20), 1080)
    }
  }
  await visible.locator('#format').selectOption('pdf')
  const pdfEvent = visible.waitForEvent('download')
  await visible.locator('#save').click()
  const pdf = await pdfEvent
  const documentBytes = await readFile(await pdf.path())
  assert.equal(documentBytes.subarray(0, 8).toString(), '%PDF-1.4')
  await visible.locator('#copy').click()
  await visible.waitForFunction(() => document.querySelector('#status').textContent)
  assert.equal(await visible.locator('#status').textContent(), 'Copied to clipboard')
  console.log('Crop, undo, download and copy passed')
  await visible.evaluate(() => chrome.storage.local.set({ resolution: 'hd' }))
  await visible.close()
  const full = await verify('page', [950, 1430], [
    [20, 0, [0, 0, 0]], [949, 499, red], [1, 500, green], [1, 600, green],
    [949, 999, green], [1, 1000, blue], [949, 1429, blue]
  ])
  assert.equal(await full.locator('#resolution').inputValue(), 'original')
  assert.deepEqual(await textPixels(full, 592), originalText, 'Stitching preserves text across the seam')
  assert.equal(await full.locator('#zoom').inputValue(), 'width')
  await full.locator('#resolution').selectOption('hd')
  assert.match(await full.locator('#size').textContent(), /Reduced to 76%/)
  await full.locator('#resolution').selectOption('original')
  await full.locator('#zoom').selectOption('fit')
  const files = {}
  for (const format of ['png', 'pdf']) {
    await full.locator('#format').selectOption(format)
    const event = full.waitForEvent('download')
    await full.locator('#save').click()
    files[format] = await readFile(await (await event).path())
  }
  // Compare every RGB sample, including small text, across multiple PDF strips.
  const expected = await full.locator('canvas').evaluate(async (canvas, png) => {
    async function digest(surface) {
      const { data } = surface.getContext('2d').getImageData(0, 0, surface.width, surface.height)
      const rgb = data.filter((_, i) => i % 4 !== 3)
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', rgb)))
    }
    const bitmap = await createImageBitmap(await (await fetch(png)).blob())
    const decoded = new OffscreenCanvas(bitmap.width, bitmap.height)
    decoded.getContext('2d').drawImage(bitmap, 0, 0)
    return [[bitmap.width, bitmap.height], await digest(canvas), await digest(decoded)]
  }, 'data:image/png;base64,' + files.png.toString('base64'))
  assert.deepEqual(expected[0], [950, 1430])
  assert.deepEqual(expected[1], expected[2], 'PNG matches capture')
  const image = files.pdf.toString('latin1').match(/\/Width 950 \/Height 1430\s+\/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/)
  assert.ok(image)
  const start = image.index + image[0].length
  const rgb = inflateSync(files.pdf.subarray(start, start + Number(image[1])))
  assert.deepEqual([...createHash('sha256').update(rgb).digest()], expected[1], 'PDF matches capture')
  console.log('Full-resolution PNG and PDF pixels match the original capture')
  await full.evaluate(() => chrome.storage.local.set({ resolution: 'auto' }))
  await full.close()
  assert.deepEqual(await pageStyles(), initialStyles)
  const area = await verify('area', [60, 50], [[0, 0, yellow], [59, 49, yellow]], async () => {
    await page.mouse.move(110, 170)
    await page.mouse.down()
    await page.mouse.move(50, 120)
    await page.mouse.up()
  })
  await area.close()
  const element = await verify('element', [120, 80], [[0, 0, yellow], [119, 79, yellow]],
    () => page.mouse.click(100, 140))
  await element.close()
  const scrolling = await verify('panel', [200, 460], [[1, 299, [0, 255, 255]], [199, 300, [255, 0, 255]]],
    () => page.mouse.click(310, 140))
  await scrolling.close()
  const cancelled = await open('area')
  await page.waitForSelector('html > div')
  const closing = cancelled.waitForEvent('close')
  await page.keyboard.press('Escape')
  await closing
  assert.equal(await page.locator('html > div').count(), 0)
  console.log('Picker cancellation passed')

  const interrupted = await open('page')
  await page.waitForFunction(() => window.scrollY === 0)
  const other = await context.newPage()
  await page.waitForFunction(() => window.scrollY === 150, null, { polling: 100 })
  assert.deepEqual(await pageStyles(), initialStyles)
  if (!interrupted.isClosed()) await interrupted.close()
  await other.close()
  console.log('Tab switch restored page state')

  const display = await open('screen')
  // Exercise the complete one-frame workflow without sharing the test machine's desktop.
  await display.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async options => {
      if (options.audio !== false) throw new Error('Unexpected microphone request')
      if (options.video.width.ideal < 1920 || options.video.height.ideal < 1080) throw new Error('Low display resolution')
      const surface = document.createElement('canvas')
      surface.width = 320
      surface.height = 200
      const stream = surface.captureStream(10)
      window.testStream = stream
      surface.getContext('2d').fillRect(0, 0, 320, 200)
      return stream
    }
  })
  await display.locator('#share').click()
  await display.locator('canvas').waitFor()
  assert.equal(await display.locator('#size').textContent(), '320 × 200 px')
  assert.equal(await display.evaluate(() => window.testStream.active), false)
  console.log('Simulated display stream stopped after capture')
  await display.close()

  const urls = await open('urls')
  await urls.locator('#urls').fill('https://example.test/\nfile:///private')
  await urls.locator('#start').click()
  await urls.waitForFunction(() => document.querySelector('[role=status]').textContent.includes('Line 2'))
  await urls.close()
  for (const [id, format] of [['images', 'png'], ['pdf', 'pdf']]) {
    const batch = await open(id)
    await batch.waitForFunction(format => document.querySelector('#output').value === format, format)
    assert.equal(await batch.locator('#pdfLayout').isVisible(), format === 'pdf')
    assert.equal(await batch.evaluate(() => chrome.permissions.contains({ origins: ['<all_urls>'] })), false)
    await batch.close()
  }
  console.log('Batch menus and URL validation passed')

  const options = await open('options')
  await options.waitForFunction(() => document.querySelector('[name=resolution]').value === 'original')
  await options.locator('[name=format]').selectOption('pdf')
  await options.locator('[name=resolution]').selectOption('hd')
  await options.locator('button[type=submit]').click()
  await options.waitForFunction(() => document.querySelector('[role=status]').textContent === 'Options saved')
  await options.reload()
  await options.waitForFunction(() => document.querySelector('[name=format]').value === 'pdf')
  assert.equal(await options.locator('kbd').count(), 4)
  await options.close()

  // The saved HD preference used to reduce this page to just 107 × 1080 inside the frame.
  await page.evaluate(() => {
    document.body.style.width = '800px'
    document.body.style.height = '8100px'
    const line = document.querySelector('p').cloneNode(true)
    line.style.top = '1144px'
    document.body.append(line)
  })
  const quick = await open('quick')
  const saved = await quick.waitForEvent('download', { timeout: 45000 })
  assert.ok(saved.suggestedFilename().endsWith('.pdf'))
  assert.equal(await saved.failure(), null)
  const longPage = await readFile(await saved.path())
  const pages = Array.from(longPage.toString('latin1').matchAll(/\/Width 800 \/Height (\d+)/g), match => Number(match[1]))
  assert.ok(pages.length > 1 && pages[0] <= 1148, 'Move the first page break above the text')
  assert.ok(pages.at(-1) >= 288, 'Avoid a nearly empty final page')
  assert.equal(pages.reduce((sum, height) => sum + height, 0), 8100)
  assert.ok(longPage.includes('/MediaBox [0 0 595.28 841.89]'))
  assert.equal(await quick.locator('#pdfLayout').inputValue(), 'auto')
  await quick.locator('#pdfLayout').selectOption('continuous')
  assert.deepEqual(await textPixels(quick, 592), originalText)
  await saved.saveAs('dist/quick.pdf')
  console.log('Options, shortcut list and quick PDF passed')

  const location = await open('options')
  const mode = location.locator('[name=saveLocation]')
  const submit = location.locator('button[type=submit]')
  const status = location.locator('form [role=status]')
  await location.waitForFunction(() => document.querySelector('[name=format]').value === 'pdf')
  assert.equal(await mode.inputValue(), 'default')
  await mode.selectOption('subfolder')
  await location.locator('[name=subfolder]').fill('../invalid')
  await submit.click()
  assert.match(await status.textContent(), /relative folder/)
  await location.locator('[name=subfolder]').fill('EasyShot/Work')
  await location.screenshot({ path: 'dist/options.png', fullPage: true })
  await location.evaluate(() => { chrome.permissions.request = async () => false })
  await submit.click()
  assert.match(await status.textContent(), /declined/)
  assert.equal(await location.evaluate(async () => (await chrome.storage.local.get('saveLocation')).saveLocation), 'default')
  await location.evaluate(() => {
    chrome.permissions.request = async request => request.permissions.join() === 'downloads'
  })
  await submit.click()
  await location.getByText('Options saved').waitFor()
  await location.reload()
  await location.locator('[name=subfolder]').waitFor()
  assert.equal(await mode.inputValue(), 'subfolder')
  assert.equal(await location.locator('[name=subfolder]').inputValue(), 'EasyShot/Work')

  // Replace only the native picker. Write real files in this test profile's private filesystem.
  await mode.selectOption('directory')
  await location.evaluate(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory()
      return root.getDirectoryHandle('Shots', { create: true })
    }
  })
  await location.locator('#choose').click()
  await location.getByText('Shots', { exact: true }).waitFor()
  await submit.click()
  await location.getByText('Options saved').waitFor()
  await location.reload()
  await location.getByText('Shots', { exact: true }).waitFor()
  assert.equal(await mode.inputValue(), 'directory')
  await quick.bringToFront()
  await quick.locator('#save').click()
  await quick.waitForFunction(() => document.querySelector('#status').textContent, null, { timeout: 15000 })
  assert.equal(await quick.locator('#status').textContent(), 'Saved to Shots')
  const result = await quick.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const folder = await root.getDirectoryHandle('Shots')
    const files = []
    for await (const file of folder.values()) {
      const pdf = await (await file.getFile()).text()
      files.push([file.name, pdf.slice(0, 8), pdf.includes('/Width 800 /Height 8100')])
    }
    return files
  })
  assert.equal(result.length, 1)
  assert.match(result[0][0], /^EasyShot-.*\.pdf$/)
  assert.equal(result[0][1], '%PDF-1.4')
  assert.equal(result[0][2], true, 'Continuous layout keeps the entire capture on a single page')
  await location.bringToFront()
  await location.locator('button[type=reset]').click()
  await location.getByText('Options saved').waitFor()
  assert.equal(await mode.inputValue(), 'default')
  // Verify persisted state without depending on the bundler's internal module names.
  const folderCount = await location.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('easyshot')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const request = db.transaction('folders').objectStore('folders').count()
      db.close()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }
  }))
  assert.equal(folderCount, 0)
  console.log('Save location validation, permission denial, folder persistence, write and reset passed')
} finally {
  await context.close()
  server.close()
}
