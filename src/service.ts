import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Settings } from './config.ts'
import { approvalGuide, commandName, packageName, serviceLabel as label } from './meta.ts'

export interface Service {
  home: string
  platform: NodeJS.Platform
  uid: number
  node: string
  script: string
  searchPath: string
  /** launchctl, replaced in tests. Resolves with the exit code. */
  launchctl?: (args: string[]) => Promise<number>
}

const launchctl = (args: string[]) => new Promise<number>(resolve => {
  execFile('/bin/launchctl', args, { timeout: 10_000, maxBuffer: 1024 * 1024 }, error =>
    resolve(!error ? 0 : typeof error.code === 'number' ? error.code : 1))
})

export function findProgram(name: string, searchPath: string) {
  for (const folder of searchPath.split(delimiter)) {
    if (!isAbsolute(folder)) continue
    try {
      const path = join(folder, name)
      accessSync(path, constants.X_OK)
      if (statSync(path).isFile()) return path
    } catch { /* Try the next folder. */ }
  }
  return null
}

const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function value(item: unknown): string {
  if (typeof item === 'string') return `<string>${xml(item)}</string>`
  if (typeof item === 'number') return `<integer>${item}</integer>`
  if (typeof item === 'boolean') return item ? '<true/>' : '<false/>'
  if (Array.isArray(item)) return `<array>${item.map(value).join('')}</array>`
  return `<dict>${Object.entries(item as object).map(([key, child]) => `<key>${xml(key)}</key>${value(child)}`).join('')}</dict>`
}

export const plist = (item: object) => '<?xml version="1.0" encoding="UTF-8"?>\n'
  + '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
  + `<plist version="1.0">${value(item)}</plist>\n`

export function agent({ home, node, script, searchPath }: Service, programs: string[]) {
  const folders = [node, ...programs.map(name => findProgram(name, searchPath))]
    .filter(path => path !== null).map(path => dirname(path))
  return {
    Label: label,
    ProgramArguments: [node, script, '--log', join(home, 'Library/Logs', label + '.log')],
    EnvironmentVariables: { PATH: [...new Set([...folders, '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':') },
    RunAtLoad: true,
    KeepAlive: { SuccessfulExit: false },
    ThrottleInterval: 20,
    ProcessType: 'Background',
    Umask: 0o077,
    // The application limits its own log. No second, unlimited one.
    StandardOutPath: '/dev/null',
    StandardErrorPath: '/dev/null',
  }
}

const file = (home: string) => join(home, 'Library/LaunchAgents', label + '.plist')

async function unload(service: Service) {
  const run = service.launchctl ?? launchctl
  const code = await run(['bootout', `gui/${service.uid}/${label}`])
  // 3 and 113 mean that it was not loaded.
  if (code !== 0 && code !== 3 && code !== 113) throw new Error('Could not stop the running service.')
  // bootout returns before the service is gone, and an immediate bootstrap would fail.
  for (let i = 0; i < 50 && await run(['print', `gui/${service.uid}/${label}`]) === 0; i++) await delay(200)
}

function macOnly(service: Service) {
  if (service.platform !== 'darwin') throw new Error(`"${commandName} service" uses a macOS LaunchAgent. On Linux, start "${commandName}" with your own service manager.`)
}

export async function install(service: Service, settings: Settings = { groups: [] }) {
  macOnly(service)
  if (/[/\\]_npx[/\\]/.test(service.script)) {
    throw new Error(`The npx cache is temporary. Run "npm install -g ${packageName}" first, then "${commandName} service install".`)
  }
  const programs = ['t3']
  if (settings.machines?.some(machine => machine.via === 't3')) {
    console.error('The login service cannot sign in to T3 Code. For linked computers, use SSH or run in the foreground. ' + approvalGuide)
  }
  if (settings.machines?.some(machine => machine.via !== 't3')) programs.push('ssh')
  if (settings.herdr) programs.push('herdr')
  if (settings.cmux) programs.push('cmux')
  const target = file(service.home)
  mkdirSync(dirname(target), { recursive: true })
  mkdirSync(join(service.home, 'Library/Logs'), { recursive: true })
  const previous = existsSync(target) ? readFileSync(target) : null
  function save(data: string | Buffer) {
    writeFileSync(target + '.tmp', data, { mode: 0o600 })
    renameSync(target + '.tmp', target)
  }
  await unload(service)
  save(plist(agent(service, programs)))
  if (await (service.launchctl ?? launchctl)(['bootstrap', `gui/${service.uid}`, target]) !== 0) {
    if (previous) save(previous)
    else rmSync(target, { force: true })
    throw new Error('launchctl could not load ' + target)
  }
  return target
}

export async function uninstall(service: Service) {
  macOnly(service)
  await unload(service)
  rmSync(file(service.home), { force: true })
  rmSync(join(service.home, 'Library/Logs', label + '.log'), { force: true })
}
