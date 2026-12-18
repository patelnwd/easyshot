import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'

const fixture = `<!doctype html>
<style>
* { margin: 0 }
body { width: 950px; height: 1430px; background: linear-gradient(red 0 500px, lime 500px 1000px, blue 1000px) }
header { position:fixed; background:black; width:100%; height:40px; }
article { position:absolute; left:40px; top:255px; width:120px; height:80px; background:yellow }
section { position:absolute; left:270px; top:255px; width:200px; height:200px; overflow:auto }
div { height:460px; background:linear-gradient(cyan 0 300px, magenta 300px) }
</style>
<header></header><article></article><section><div></div></section>`
const server = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' })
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
  assert.equal(await visible.locator('#size').textContent(), '1920 × 1080 px')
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
    const event = visible.waitForEvent('download')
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
  await visible.close()
  const full = await verify('page', [950, 1430], [
    [20, 0, [0, 0, 0]], [949, 499, red], [1, 500, green], [1, 600, green],
    [949, 999, green], [1, 1000, blue], [949, 1429, blue]
  ])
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
  assert.equal(await display.locator('#size').textContent(), '1920 × 1080 px')
  await display.locator('#resolution').selectOption('original')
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
    assert.equal(await batch.evaluate(() => chrome.permissions.contains({ origins: ['<all_urls>'] })), false)
    await batch.close()
  }
  console.log('Batch menus and URL validation passed')

  const options = await open('options')
  await options.locator('[name=format]').selectOption('pdf')
  await options.locator('button[type=submit]').click()
  await options.waitForFunction(() => document.querySelector('[role=status]').textContent === 'Options saved')
  await options.reload()
  await options.waitForFunction(() => document.querySelector('[name=format]').value === 'pdf')
  assert.equal(await options.locator('kbd').count(), 4)
  await options.close()

  const quick = await open('quick')
  const saved = await quick.waitForEvent('download', { timeout: 20000 })
  assert.ok(saved.suggestedFilename().endsWith('.pdf'))
  assert.equal(await saved.failure(), null)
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
      files.push([file.name, await (await file.getFile()).slice(0, 8).text()])
    }
    return files
  })
  assert.equal(result.length, 1)
  assert.match(result[0][0], /^EasyShot-.*\.pdf$/)
  assert.equal(result[0][1], '%PDF-1.4')
  await location.bringToFront()
  await location.locator('button[type=reset]').click()
  await location.getByText('Options saved').waitFor()
  assert.equal(await mode.inputValue(), 'default')
  assert.equal(await location.evaluate(async () => (await import('./save.js')).savedDirectory()), undefined)
  console.log('Save location validation, permission denial, folder persistence, write and reset passed')
} finally {
  await context.close()
  server.close()
}
