import { execFile } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

export type Open = (path: string) => Promise<void>

type Run = (command: string, args: string[]) => Promise<string>

export interface OpenOptions {
  platform?: NodeJS.Platform
  exec?: Run
}

export function headless(platform = process.platform, env = process.env) {
  return platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY
}

// `t3 app` refuses to run inside SSH sessions, but this server always runs on the machine itself.
const { SSH_CONNECTION: _connection, SSH_TTY: _tty, ...environment } = process.env

const run: Run = (command, args) => new Promise((resolve, reject) => {
  execFile(command, args, {
    shell: false, timeout: 20_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, encoding: 'utf8',
    env: environment,
  }, (error, stdout, stderr) => {
    if (error) reject(new Error(stderr.includes('Could not reach') ? 'App not running' : 'Command failed'))
    else resolve(stdout)
  })
})

/** Only validated T3 links reach the desktop. This operation takes no folder argument. */
export async function openLink(link: string, { exec = run, platform = process.platform }: OpenOptions = {}) {
  await exec(platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [link])
}

// Opens only. Nothing here sends a message or closes anything.
export async function openProject(path: string, { exec = run, platform = process.platform }: OpenOptions = {}) {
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
