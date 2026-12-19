// Paper dimensions in points. Fit the image with a quarter-inch print margin.
const a4 = { width: 595.28, height: 841.89 }
const letter = { width: 612, height: 792 }
const margin = 18
const paperScale = (width, paper) => Math.min(0.75, (paper.width - 2 * margin) / width)

// Look just above the page boundary for two adjacent rows with little ink.
// Horizontal contrast works for light and dark themes, including columns
// separated by rules. Prefer the latest break when scores are equal.
function pageBreak(context, width, end, capacity) {
  const rows = Math.min(160, Math.floor(capacity * 0.1))
  const { data } = context.getImageData(0, end - rows, width, rows + 1)
  let best = end, score = Infinity, below
  for (let row = rows; row >= 0; row--) {
    const offset = row * width * 4
    let edges = 0
    for (let i = offset + 4; i < offset + width * 4; i += 4) {
      if (Math.abs(data[i] - data[i - 4]) > 12 ||
          Math.abs(data[i + 1] - data[i - 3]) > 12 ||
          Math.abs(data[i + 2] - data[i - 2]) > 12) edges++
    }
    if (row < rows && edges + below < score) {
      score = edges + below
      best = end - rows + row + 1
      if (!score) break
    }
    below = edges
  }
  return best
}

export async function pdfPages(canvas, layout) {
  const { width, height } = canvas
  const paper = layout === 'letter' ? letter : a4
  const capacity = Math.floor((paper.height - 2 * margin) / paperScale(width, paper))
  const split = layout === 'a4' || layout === 'letter' ||
    (layout === 'auto' && height > 2 * width && height > capacity)
  if (!split) return [await pdfImage(canvas, 0, height)]

  const pages = []
  for (let top = 0; top < height;) {
    let end = height
    if (height - top > capacity) {
      // Leave at least a quarter sheet for the last page instead of a thin strip.
      const limit = Math.min(top + capacity, height - Math.ceil(capacity / 4))
      end = pageBreak(canvas.getContext('2d'), width, limit, capacity)
    }
    pages.push(await pdfImage(canvas, top, end - top, paper))
    top = end
  }
  return pages
}

// PDF's DeviceRGB expects packed RGB. Read and compress in strips so even a
// long page doesn't need a second full-size pixel buffer.
async function pdfImage(canvas, top, height, paper) {
  const { width } = canvas
  const context = canvas.getContext('2d')
  const rows = Math.max(1, Math.floor(1_048_576 / width))
  let y = 0
  const pixels = new ReadableStream({
    pull(controller) {
      const count = Math.min(rows, height - y)
      const { data } = context.getImageData(0, top + y, width, count)
      let out = 0
      for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3]
        if (alpha === 255) {
          data[out++] = data[i]
          data[out++] = data[i + 1]
          data[out++] = data[i + 2]
        } else {
          // Composite transparent pixels on the same white as the preview.
          for (let c = 0; c < 3; c++) data[out++] = 255 - (255 - data[i + c]) * alpha / 255
        }
      }
      controller.enqueue(data.subarray(0, out))
      y += count
      if (y === height) controller.close()
    }
  })
  const compressed = pixels.pipeThrough(new CompressionStream('deflate'))
  return { width, height, paper, blob: await new Response(compressed).blob() }
}

// Scale page coordinates for long screenshots without dropping source pixels.
export function pdf(images) {
  const parts = []
  const offsets = [0]
  let length = 0
  // All structural strings are ASCII. Binary image data stays in Blobs.
  function append(part) {
    parts.push(part)
    length += typeof part === 'string' ? part.length : part.size
  }
  function object(body, data) {
    const id = offsets.length
    offsets.push(length)
    append(id + ' 0 obj\n' + body + '\n')
    if (data) {
      append('stream\n')
      append(data)
      append('\nendstream\n')
    }
    append('endobj\n')
  }

  const pageScale = ({ width, height }) => Math.min(0.75, 14400 / Math.max(width, height))
  // Ask readers to open tall screenshots at the top, fitted to the window width.
  const first = images[0]
  const view = first && !first.paper && first.height > first.width
    ? ` /OpenAction [3 0 R /FitH ${(first.height * pageScale(first)).toFixed(3)}]` : ''
  append('%PDF-1.4\n')
  object('<< /Type /Catalog /Pages 2 0 R' + view + ' >>')
  const kids = images.map((_, i) => (3 + 3 * i) + ' 0 R')
  object('<< /Type /Pages /Count ' + images.length + ' /Kids [' + kids.join(' ') + '] >>')
  for (const { width, height, blob, paper } of images) {
    const scale = paper ? paperScale(width, paper) : pageScale({ width, height })
    const w = (width * scale).toFixed(3)
    const h = (height * scale).toFixed(3)
    const x = paper ? ((paper.width - width * scale) / 2).toFixed(3) : 0
    const y = paper ? (paper.height - margin - height * scale).toFixed(3) : 0
    const image = offsets.length + 1
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${paper?.width ?? w} ${paper?.height ?? h}]
      /Resources << /XObject << /Shot ${image} 0 R >> >> /Contents ${image + 1} 0 R >>`)
    object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height}
      /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${blob.size} >>`, blob)
    const draw = `q ${w} 0 0 ${h} ${x} ${y} cm /Shot Do Q`
    object('<< /Length ' + draw.length + ' >>', draw)
  }
  const xref = length
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n')
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10, '0') + ' 00000 n \n')
  append(`trailer\n<< /Root 1 0 R /Size ${offsets.length} >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts, { type: 'application/pdf' })
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0)
  return n
})

async function checksum(blob) {
  let crc = 0xffffffff
  const bytes = new Uint8Array(await blob.arrayBuffer())
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
  return ~crc
}

// ZIP32, stored entries. PNG/JPEG/WebP images are already compressed.
export async function zip(images) {
  const files = [], directory = []
  let offset = 0, directorySize = 0
  for (const [index, { blob }] of images.entries()) {
    const name = 'EasyShot-' + String(index + 1).padStart(3, '0') + '.' + blob.type.split('/')[1]
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(12, 33, true) // 1980-01-01
    local.setUint32(14, await checksum(blob), true)
    local.setUint32(18, blob.size, true)
    local.setUint32(22, blob.size, true)
    local.setUint16(26, name.length, true)
    files.push(local, name, blob)

    const entry = new DataView(new ArrayBuffer(46))
    entry.setUint32(0, 0x02014b50, true)
    entry.setUint16(4, 20, true)
    new Uint8Array(entry.buffer, 6, 26).set(new Uint8Array(local.buffer, 4))
    entry.setUint32(42, offset, true)
    directory.push(entry, name)
    directorySize += entry.byteLength + name.length
    offset += local.byteLength + name.length + blob.size
    if (offset + directorySize > 0xffffffff || images.length > 65535) {
      throw new Error('ZIP limit exceeded. Capture fewer pages at once.')
    }
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, images.length, true)
  end.setUint16(10, images.length, true)
  end.setUint32(12, directorySize, true)
  end.setUint32(16, offset, true)
  return new Blob([...files, ...directory, end], { type: 'application/zip' })
}

export function encode(canvas, format) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Encoding failed')), 'image/' + format, 1)
  })
}
