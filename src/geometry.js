// CSS coordinates are converted at each edge to avoid accumulating rounding errors.
export function rectangle(a, b) {
  return {
    x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y)
  }
}

export function pixels(rect, scaleX, scaleY) {
  const x = Math.round(rect.x * scaleX)
  const y = Math.round(rect.y * scaleY)
  return {
    x, y,
    width: Math.round((rect.x + rect.width) * scaleX) - x,
    height: Math.round((rect.y + rect.height) * scaleY) - y
  }
}

export const fullHD = { width: 1920, height: 1080 }

export function fitFullHD({ width, height }) {
  const scale = Math.min(fullHD.width / width, fullHD.height / height)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  return { x: Math.floor((fullHD.width - w) / 2), y: Math.floor((fullHD.height - h) / 2), width: w, height: h }
}

function fitsCanvas(width, height) {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 &&
    width <= 32767 && height <= 32767 && width * height <= 64_000_000
}

// Request more detail from Firefox's renderer. Bound both the temporary
// viewport and the stitched image so enhancement cannot break a long page.
export function captureBoost({ innerWidth, innerHeight, ratio, width, height }) {
  // Aim for two rendered pixels per CSS pixel. Fall back in steps on long pages.
  const target = Math.min(3 * ratio, Math.max(2, fullHD.width / innerWidth, fullHD.height / innerHeight))
  for (const scale of [target, 2, 1.75, 1.5, 1.25]) {
    if (scale <= ratio || scale > target) continue
    if (fitsCanvas(Math.ceil(innerWidth * scale), Math.ceil(innerHeight * scale)) &&
        fitsCanvas(Math.ceil(width * scale), Math.ceil(height * scale))) return scale / ratio
  }
  return 1
}

export function checkSize(width, height) {
  if (!fitsCanvas(width, height)) {
    throw new Error('Image size is outside the supported range. Zoom out or capture a smaller section.')
  }
}

export function tiles({ width, height, viewWidth, viewHeight }) {
  const count = Math.ceil(width / viewWidth) * Math.ceil(height / viewHeight)
  if (!Number.isFinite(count) || count > 80) {
    throw new Error('Too many sections to capture. Zoom out or choose a smaller region.')
  }
  const result = []
  for (let y = 0; y < height; y += viewHeight) {
    for (let x = 0; x < width; x += viewWidth) {
      result.push({
        x, y, width: Math.min(viewWidth, width - x), height: Math.min(viewHeight, height - y),
        left: Math.min(x, width - viewWidth), top: Math.min(y, height - viewHeight)
      })
    }
  }
  return result
}
