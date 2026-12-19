import test from 'node:test'
import assert from 'node:assert/strict'
import { captureBoost, fitFullHD, rectangle, pixels, tiles, checkSize } from '../src/geometry.js'

test('Full HD centers the whole image without stretching or losing thin selections', () => {
  assert.deepEqual(fitFullHD({ width: 3840, height: 2160 }), { x: 0, y: 0, width: 1920, height: 1080 })
  assert.deepEqual(fitFullHD({ width: 800, height: 600 }), { x: 240, y: 0, width: 1440, height: 1080 })
  assert.deepEqual(fitFullHD({ width: 2000, height: 500 }), { x: 0, y: 300, width: 1920, height: 480 })
  assert.equal(fitFullHD({ width: 1, height: 32000 }).width, 1)
})

test('Firefox requests higher resolution only within the image budget', () => {
  const layout = { innerWidth: 1280, innerHeight: 720, ratio: 1, width: 1280, height: 3000 }
  assert.equal(captureBoost(layout), 2)
  assert.equal(captureBoost({ ...layout, ratio: 2 }), 1)
  assert.equal(captureBoost({ ...layout, height: 30000 }), 1)
  assert.equal(captureBoost({ ...layout, width: 6000, height: 6000 }), 1.25)
  assert.equal(captureBoost({ ...layout, height: 18000 }), 1.5)
  assert.equal(captureBoost({ ...layout, ratio: 3 }), 1)
})

test('crop normalizes any drag direction', () => {
  const expected = { x: 10, y: 20, width: 90, height: 40 }
  assert.deepEqual(rectangle({ x: 100, y: 20 }, { x: 10, y: 60 }), expected)
  assert.deepEqual(rectangle({ x: 10, y: 60 }, { x: 100, y: 20 }), expected)
})

test('uneven last tile reads only the new pixels at both edges', () => {
  const plan = tiles({ width: 1025, height: 1407, viewWidth: 800, viewHeight: 600 })
  assert.equal(plan.length, 6)
  assert.deepEqual(plan.at(-1), { x: 800, y: 1200, width: 225, height: 207, left: 225, top: 807 })
})

test('fractional zoom preserves the full image without pixel gaps or overlaps', () => {
  for (const scale of [0.8, 1, 1.25, 1.5, 2]) {
    const plan = tiles({ width: 1543, height: 3101, viewWidth: 733, viewHeight: 507 })
    const rects = plan.map(rect => pixels(rect, scale, scale))
    for (const [i, rect] of rects.entries()) {
      if (rect.x) assert.equal(rects[i - 1].x + rects[i - 1].width, rect.x)
      if (rect.y) assert.equal(rects[i - 3].y + rects[i - 3].height, rect.y)
    }
    assert.equal(rects.at(-1).x + rects.at(-1).width, Math.round(1543 * scale))
    assert.equal(rects.at(-1).y + rects.at(-1).height, Math.round(3101 * scale))
  }
})

test('rejects impossible or oversized captures', () => {
  assert.throws(() => checkSize(0, 200))
  assert.throws(() => checkSize(100, 40000))
  assert.throws(() => checkSize(8000, 8001))
  assert.throws(() => tiles({ width: 500, height: 20000, viewWidth: 500, viewHeight: 200 }))
  assert.throws(() => tiles({ width: 500, height: 200, viewWidth: 0, viewHeight: 200 }))
})
