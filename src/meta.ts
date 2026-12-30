import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// All names come from package.json: "name", "productName" and the key of "bin". Rename there.
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as
  { name: string, productName: string, version: string, bin: Record<string, string> }

export const packageName = manifest.name
export const productName = manifest.productName
export const commandName = Object.keys(manifest.bin)[0]!
export const version = manifest.version
export const configPath = join(homedir(), '.config', packageName, 'config.json')
export const serviceLabel = 'local.' + packageName
export const defaultPort = 43110
export const approvalGuide = `Run "${commandName} --port 0" in a terminal and approve read-only access in T3 Code. Open the address printed there.`
export const initCommand = `npx ${packageName} init ~/code`

/** Fills the names into the static page files. */
export const fillNames = (text: string) => text.replaceAll('{{product}}', productName).replaceAll('{{command}}', commandName)
