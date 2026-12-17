export function webAddress(value) {
  try {
    const url = new URL(value)
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch {
    // Invalid addresses are reported together with their line number below.
  }
}

export function parseList(text) {
  const targets = []
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    const url = webAddress(line.trim())
    if (!url) throw new Error('Line ' + (index + 1) + ' needs an HTTP or HTTPS address without embedded credentials.')
    targets.push({ url })
  }
  if (!targets.length) throw new Error('Enter at least one URL.')
  return targets
}
