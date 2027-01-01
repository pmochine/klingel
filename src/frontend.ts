import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { extractClient } from './asar.ts'
import { commandName, defaultPort, fillNames, packageName, productName } from './meta.ts'
import { readSettings } from './config.ts'

const installed = '/Applications/T3 Code (Beta).app/Contents/Resources/app.asar'
const marker = '.' + packageName + '-t3-frontend'
const signature = packageName + ' t3-frontend v1\n'

function owned(folder: string) {
  const directory = lstatSync(folder, { throwIfNoEntry: false })
  if (!directory) return false
  const path = join(folder, marker)
  if (directory.isDirectory() && lstatSync(path, { throwIfNoEntry: false })?.isFile()
    && readFileSync(path, 'utf8') === signature) return true
  throw new Error('Refusing to replace a folder without a valid ' + marker + ' file.')
}

export function wrapFrontend(html: string, port: number) {
  if (!html.includes('<div id="root"') || !html.includes('</body>')) {
    throw new Error('Unrecognized T3 Code index.html.')
  }
  const panel = readFileSync(new URL('../public/t3-panel.html', import.meta.url), 'utf8')
  return html.replace('</body>', () => fillNames(panel).replaceAll('{{port}}', String(port)) + '</body>')
}

export function buildFrontend(folder: string, port: number, archive = installed) {
  const parent = dirname(folder)
  owned(folder)
  mkdirSync(parent, { recursive: true })
  const temp = mkdtempSync(join(parent, marker + '-'))
  const next = join(temp, 'next')
  const previous = join(temp, 'previous')
  let saved = false
  try {
    mkdirSync(next, { mode: 0o700 })
    extractClient(archive, next)
    const index = join(next, 'index.html')
    writeFileSync(index, wrapFrontend(readFileSync(index, 'utf8'), port))
    writeFileSync(join(next, marker), signature, { flag: 'wx' })
    if (owned(folder)) {
      renameSync(folder, previous)
      saved = true
    }
    try {
      renameSync(next, folder)
    } catch (error) {
      if (saved) {
        renameSync(previous, folder)
        saved = false
      }
      throw error
    }
    saved = false
  } finally {
    // If even rollback failed, keep the old copy for recovery.
    if (!saved) rmSync(temp, { recursive: true, force: true })
  }
}

export function frontend(folder = join(homedir(), '.local', 'share', packageName, 't3-frontend')) {
  const { settings } = readSettings()
  const target = resolve(folder)
  const port = settings.port ?? defaultPort
  buildFrontend(target, port)
  console.log(target)
  if (!settings.t3Frontend) console.log('Set "t3Frontend": true in config.json to allow the sidebar.')
  console.log(`Run ${commandName} on port ${port}. Save unsent work in T3 Code.
View → Use Custom Frontend… → paste the folder above → Trust and Use.
To remove the ${productName} sidebar, choose View → Restore Bundled Frontend.`)
}
