import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'

const manifest = JSON.parse(await readFile('src/manifest.json', 'utf8'))
const packaging = process.argv.includes('--zip')
const entries = [
  'background.js', 'popup.js', 'editor.js', 'batch.js', 'options.js',
  '*.css', '*.html', 'icons/logo.svg', ...Object.values(manifest.icons)
]

async function archive(name, cwd, files) {
  const bytes = execFileSync('zip', ['-q', '-9', '-X', '-r', '-', ...files], { cwd })
  const path = `releases/easyshot-${name}-${manifest.version}.zip`
  await writeFile(path, bytes)
  console.log('Packaged', path, bytes.length, 'bytes')
}

if (packaging) await mkdir('releases', { recursive: true })
for (const browser of ['chrome', 'firefox']) {
  const folder = 'dist/' + browser
  // Clear only generated extension files so old chunks can't enter a release.
  await rm(folder, { recursive: true, force: true })
  await build({
    entryPoints: entries.map(file => 'src/' + file),
    outbase: 'src',
    outdir: folder,
    loader: { '.html': 'copy', '.svg': 'copy', '.png': 'copy' },
    bundle: true,
    splitting: true,
    chunkNames: 'chunks/[hash]',
    format: 'esm',
    target: ['chrome116', 'firefox142'],
    minify: true,
    charset: 'utf8'
  })
  const output = structuredClone(manifest)
  if (browser === 'firefox') {
    delete output.minimum_chrome_version
    output.background = { scripts: ['background.js'], type: 'module' }
    output.browser_specific_settings = {
      gecko: {
        id: 'easyshot@patelnwd.github.io',
        strict_min_version: '142.0',
        data_collection_permissions: { required: ['none'] }
      }
    }
  }
  await writeFile(folder + '/manifest.json', JSON.stringify(output) + '\n')
  console.log('Built ' + folder)
  if (packaging) await archive(browser, folder, ['.'])
}

// Firefox reviewers need the readable inputs and instructions for the exact build.
if (packaging) {
  await archive('source', '.', [
    'src', 'scripts/build.js', 'package.json', 'pnpm-lock.yaml', '.nvmrc', 'README.md', 'LICENSE'
  ])
}
