#!/usr/bin/env node
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { command } from './cli.ts'
import { ConfigError, readSettings } from './config.ts'
import { demo } from './demo.ts'
import { frontend } from './frontend.ts'
import { init } from './init.ts'
import { watched } from './live.ts'
import { logger } from './log.ts'
import { change, edit, relocate } from './manage.ts'
import { approvalGuide, commandName, configPath, defaultPort, initCommand, productName, version } from './meta.ts'
import { shortPath } from './paths.ts'
import { serve } from './server.ts'
import { findProgram, install, uninstall } from './service.ts'
import { T3Session } from './t3.ts'

const session = new T3Session()
const terminal = process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY
let serving = false

const usage = 'Usage:\n' + [
  ['[--port <number>]', 'start the page on 127.0.0.1'],
  ['--demo', 'start with invented projects'],
  ['init [folder...] [--yes]', 'find Git repositories and add them'],
  ['init --t3 [folder...]', 'include the projects known to local T3 Code'],
  ['init --linked --start', 'use a computer linked in T3 Code'],
  ['init --t3-port <port>', 'use this local T3 Code HTTP port'],
  ['init --ssh <host> [folder...] --start', 'add an SSH machine and start the page'],
  ['init --machine <name>', 'find more repositories on a machine'],
  ['init --depth <levels>', 'search deeper (default 4, maximum 32)'],
  ['init --recent <days>', 'only add recently active projects'],
  ['list [query] [--json]', 'projects and who is waiting'],
  ['list --machine <name>', 'projects on one machine (or local)'],
  ['path <name>', 'folder of one project'],
  ['relocate <name> <folder>', 'correct a project path without moving files'],
  ['relocate --disk <old> <new>', 'correct all paths under a drive or folder'],
  ['open <name> [--herdr]', 'open one project'],
  ['rename <name> <new name>', 'rename a project'],
  ['rename --group <old> <new>', 'rename a group'],
  ['move <project> <group>', 'move a project to an existing or new group'],
  ['hide [--group] <name>', 'hide a project or group'],
  ['show [--group] <name>', 'show a hidden project or group'],
  ['edit', 'print the configuration path and open $VISUAL or $EDITOR if set'],
  ['service install|uninstall', 'run at login (macOS)'],
  ['t3-frontend [folder]', 'copy the T3 Code frontend with a sidebar (experimental)'],
  ['--version', ''],
].map(([args, text]) => `  ${commandName} ${args!.padEnd(28)} ${text}`.trimEnd()).join('\n') + `\n\nUse --machine with init, list, path, open, rename, move, hide or show.\nExample: ${commandName} list --machine Workshop`

class UsageError extends Error {}

async function start(flags: { demo?: boolean, port?: string, log?: string, 't3-port'?: string }) {
  const port = flags.port === undefined ? undefined : Number(flags.port)
  if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port <= 65535)) throw new UsageError()
  const log = logger(flags.log)
  process.on('uncaughtException', () => {
    log('crash')
    void session.close().finally(() => process.exit(1))
  })
  const live = flags.demo ? (state => () => state)(demo()) : watched(configPath, log, session)
  // The demo ignores the user's configuration, including its port.
  const listen = port ?? (flags.demo ? defaultPort : live().settings.port ?? defaultPort)
  const server = await serve({ live, port: listen, demo: flags.demo, log }).catch(error => {
    if (error.code !== 'EADDRINUSE') throw error
    throw new Error(`Port ${listen} is in use. Is it already running? Run "${commandName} --port 0" to use a free port.`)
  })
  serving = true
  log('start')
  if (!flags.demo) {
    if (!live().settings.groups.length) console.log(`No projects yet (${shortPath(configPath)}). Run: ${initCommand}`)
    const { groups, machines } = live().settings
    if ((!machines?.length || groups.some(group => group.projects.some(project => !project.machine))) && !findProgram('t3', process.env.PATH ?? '')) {
      console.log('The t3 command is not on your PATH. Local projects are listed without chat status.')
    }
    if (machines?.some(machine => machine.via !== 't3') && !findProgram('ssh', process.env.PATH ?? '')) console.log('The ssh command is not on your PATH.')
  }
  // Do not wait on a new sign-in before serving local or SSH projects.
  const address = server.address()
  if (address && typeof address !== 'string') console.log(`${productName}${flags.demo ? ' demo' : ''}: http://127.0.0.1:${address.port}`)
  if (!flags.demo && !session.current && live().settings.machines?.some(machine => machine.via === 't3')) {
    if (flags.log || !terminal) console.error(approvalGuide)
    else {
      const t3Port = flags['t3-port'] === undefined ? live().settings.t3Port : Number(flags['t3-port'])
      void session.login(t3Port, 'linked').then(() => {
        console.log('Connected to T3 Code. Reload the page to see linked projects.')
      }, error => console.error(error instanceof Error ? error.message : 'T3 Code sign-in failed.'))
    }
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.off(signal, cancel)
    process.once(signal, () => {
      live().overview.stop()
      void session.close()
      server.close(() => log('stopped'))
      server.closeAllConnections()
    })
  }
}

async function service(action: string | undefined) {
  if (action !== 'install' && action !== 'uninstall') throw new UsageError()
  const target = {
    home: homedir(), platform: process.platform, uid: process.getuid?.() ?? 0, node: process.execPath,
    script: fileURLToPath(import.meta.url), searchPath: process.env.PATH ?? '',
  }
  if (action === 'uninstall') {
    await uninstall(target)
    console.log('Service removed. Your configuration stays.')
    return
  }
  const { settings } = readSettings()
  await install(target, settings)
  console.log(`Service installed: http://127.0.0.1:${settings.port ?? defaultPort}`)
}

async function main(argv: string[]) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv, allowPositionals: true,
      options: {
        demo: { type: 'boolean' }, port: { type: 'string' }, log: { type: 'string' }, yes: { type: 'boolean' },
        json: { type: 'boolean' }, herdr: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
        linked: { type: 'boolean' }, t3: { type: 'boolean' }, 't3-port': { type: 'string' },
        depth: { type: 'string' }, recent: { type: 'string' }, ssh: { type: 'string' }, start: { type: 'boolean' },
        disk: { type: 'boolean' }, group: { type: 'boolean' }, machine: { type: 'string' },
      },
    })
  } catch {
    throw new UsageError()
  }
  const { values, positionals: [name, ...rest] } = parsed
  if (values.help) return console.log(usage)
  if (values.version) return console.log(version)
  const allowed: Record<string, string[]> = {
    start: ['demo', 'port', 'log', 't3-port'],
    init: ['yes', 'machine', 'depth', 'recent', 'ssh', 'start', 'port', 't3', 'linked', 't3-port'],
    list: ['json', 'machine'], path: ['machine'], open: ['herdr', 'machine'], service: [], 't3-frontend': [],
    relocate: ['disk', 'machine'], rename: ['group', 'machine'], move: ['machine'], hide: ['group', 'machine'], show: ['group', 'machine'], edit: [],
  }
  const key = name ?? 'start'
  const known = allowed[key]
  if (!Object.hasOwn(allowed, key) || !known || Object.keys(values).some(flag => !known.includes(flag))) throw new UsageError()
  if (values['t3-port'] !== undefined && (values.demo || !/^[1-9]\d{0,4}$/.test(values['t3-port']) || Number(values['t3-port']) > 65535)) throw new UsageError()
  if (!name) return start(values)
  if (name === 'start' || (values.group && values.machine !== undefined)) throw new UsageError()
  if (name === 'init') {
    if (values.port !== undefined && (!values.start || !/^\d{1,5}$/.test(values.port) || Number(values.port) > 65535)) throw new UsageError()
    const saved = await init(rest, values, configPath, undefined, session)
    if (values.start && saved) await start(values)
    return
  }
  if (name === 'relocate') {
    if (rest.length !== 2) throw new UsageError()
    return console.log(await relocate(rest[0]!, rest[1]!, !!values.disk, configPath, values.machine))
  }
  if (name === 'edit') {
    if (rest.length) throw new UsageError()
    return edit()
  }
  if (name === 'rename' || name === 'move' || name === 'hide' || name === 'show') {
    if (rest.length !== (name === 'rename' || name === 'move' ? 2 : 1)) throw new UsageError()
    return console.log(change(name, rest[0]!, rest[1], values.group, configPath, values.machine))
  }
  if (name === 't3-frontend') {
    if (rest.length > 1) throw new UsageError()
    return frontend(rest[0])
  }
  if (name === 'service') {
    if (rest.length !== 1) throw new UsageError()
    return service(rest[0])
  }
  const text = rest.join(' ')
  if (name !== 'list' && !text) throw new UsageError()
  console.log(await command(name as 'list' | 'path' | 'open', text, { ...values, session: terminal ? session : undefined }))
}

function cancel() {
  // A cancelled --yes scan must not finish by writing its preview.
  void session.close().finally(() => process.exit(130))
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, cancel)
try {
  await main(process.argv.slice(2))
} catch (error) {
  if (error instanceof UsageError) console.error(usage)
  else console.error(error instanceof ConfigError || error instanceof Error ? error.message : 'Failed')
  process.exitCode = error instanceof UsageError ? 2 : 1
} finally {
  if (!serving) await session.close()
}
