import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const manifest = JSON.parse(await readFile('src/manifest.json', 'utf8'))
for (const browser of ['chrome', 'firefox']) {
  const folder = 'dist/' + browser
  await cp('src', folder, { recursive: true })
  if (browser === 'firefox') {
    delete manifest.minimum_chrome_version
    manifest.background = { scripts: ['background.js'], type: 'module' }
    manifest.browser_specific_settings = {
      gecko: {
        id: 'easyshot@patelnwd.github.io',
        strict_min_version: '142.0',
        data_collection_permissions: { required: ['none'] }
      }
    }
    await writeFile(folder + '/manifest.json', JSON.stringify(manifest, null, 2) + '\n')
  }
  if (process.argv.includes('--zip')) {
    await mkdir('releases', { recursive: true })
    const archive = '../../releases/easyshot-' + browser + '-' + manifest.version + '.zip'
    execFileSync('zip', ['-q', '-FS', '-r', archive, '.'], { cwd: folder })
  }
  console.log('Built ' + folder)
}
