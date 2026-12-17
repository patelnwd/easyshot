// PDF stores each JPEG stream directly. Use one page per capture and scale
// the page coordinates for long screenshots without dropping source pixels.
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

  append('%PDF-1.4\n')
  object('<< /Type /Catalog /Pages 2 0 R >>')
  const kids = images.map((_, i) => (3 + 3 * i) + ' 0 R')
  object('<< /Type /Pages /Count ' + images.length + ' /Kids [' + kids.join(' ') + '] >>')
  for (const { width, height, blob } of images) {
    const scale = Math.min(0.75, 14400 / Math.max(width, height))
    const w = (width * scale).toFixed(3)
    const h = (height * scale).toFixed(3)
    const image = offsets.length + 1
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}]
      /Resources << /XObject << /Shot ${image} 0 R >> >> /Contents ${image + 1} 0 R >>`)
    object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height}
      /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>`, blob)
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Shot Do Q`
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

export function download(blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  const timestamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-')
  link.download = 'EasyShot-' + timestamp + '.' + blob.type.split('/')[1]
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
