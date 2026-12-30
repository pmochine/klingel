import { execFile } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { record } from './config.ts'
import { activeSocket } from './run.ts'

export interface Target {
  path: string
  session?: string
  workspace?: string
}

export type Place = 't3' | 'herdr'
export type Open = (place: Place, target: Target) => Promise<void>

type Run = (command: string, args: string[], socket?: string) => Promise<string>

export interface OpenOptions {
  cmux?: boolean
  platform?: NodeJS.Platform
  exec?: Run
  socketFor?: typeof activeSocket
}

export function headless(platform = process.platform, env = process.env) {
  return platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY
}

// `t3 app` refuses to run inside SSH sessions, but this server always runs on the machine itself.
const { SSH_CONNECTION: _connection, SSH_TTY: _tty, ...environment } = process.env

const run: Run = (command, args, socket) => new Promise((resolve, reject) => {
  execFile(command, args, {
    shell: false, timeout: 20_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, encoding: 'utf8',
    env: socket ? { ...environment, HERDR_SOCKET_PATH: socket } : environment,
  }, (error, stdout, stderr) => {
    if (error) reject(new Error(stderr.includes('Could not reach') ? 'App not running' : 'Command failed'))
    else resolve(stdout)
  })
})

/** Only validated T3 links reach the desktop. This operation takes no folder argument. */
export async function openLink(link: string, { exec = run, platform = process.platform }: OpenOptions = {}) {
  await exec(platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [link])
}

const list = (value: unknown) => Array.isArray(value) ? value.filter(record) : []

/** The cmux window that shows the herdr session. */
export function findWindow(tree: unknown, processes: string, session: string) {
  const line = processes.split('\n').map(text => text.trim().split(/\s+/))
    .find(([tty, command, flag, ...name]) => tty?.startsWith('tty') && command?.split('/').at(-1) === 'herdr'
      && flag === '--session' && name.join(' ') === session)
  if (!line || !record(tree)) return null
  for (const window of list(tree.windows)) {
    for (const workspace of list(window.workspaces)) {
      const surfaces = list(workspace.panes).flatMap(pane => list(pane.surfaces))
      if (surfaces.some(surface => surface.tty === line[0]) && typeof workspace.ref === 'string'
        && typeof window.ref === 'string') return { window: window.ref, workspace: workspace.ref }
    }
  }
  return null
}

async function openT3(path: string, exec: Run, platform: NodeJS.Platform) {
  const front = () => exec('/usr/bin/open', ['-b', 'com.t3tools.t3code'])
  try {
    await exec('t3', ['app', path])
  } catch (error) {
    // Only macOS can start the desktop app for us.
    if (platform !== 'darwin' || !(error instanceof Error) || error.message !== 'App not running') throw error
    await front()
    for (let attempt = 0; ; attempt++) {
      await delay(2_000)
      try {
        await exec('t3', ['app', path])
        break
      } catch (again) {
        if (attempt === 5) throw again
      }
    }
  }
  if (platform === 'darwin') await front()
}

async function openHerdr({ session, workspace }: Target, exec: Run, socketFor: typeof activeSocket, cmux: boolean) {
  if (!session || !workspace) throw new Error('No herdr workspace')
  const socket = await socketFor(session)
  if (!cmux) {
    await exec('herdr', ['workspace', 'focus', workspace], socket)
    return
  }
  const [tree, processes] = await Promise.all([
    exec('cmux', ['tree', '--all', '--json']),
    exec('/bin/ps', ['-axo', 'tty=,command=']),
  ])
  const place = findWindow(JSON.parse(tree), processes, session)
  if (!place) throw new Error('Session is not shown in any window')
  await exec('herdr', ['workspace', 'focus', workspace], socket)
  await exec('cmux', ['select-workspace', '--workspace', place.workspace, '--window', place.window])
  await exec('/usr/bin/open', ['-b', 'com.cmuxterm.app'])
}

// Opens only. No path here sends a message or closes anything.
export async function openProject(place: Place, target: Target, options: OpenOptions = {}) {
  const { exec = run, socketFor = activeSocket, cmux = false, platform = process.platform } = options
  if (place === 't3') await openT3(target.path, exec, platform)
  else await openHerdr(target, exec, socketFor, cmux)
}
