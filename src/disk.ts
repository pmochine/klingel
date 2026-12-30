import { spawn } from 'node:child_process'
import { SourceError } from './run.ts'

// Check a shared mount once per refresh. An unavailable mount should cost
// one timeout even when it contains hundreds of configured projects.
export function mountPoint(path: string) {
  return /^\/(?:(?:Volumes|mnt|net)\/[^/]+|(?:run\/)?media\/[^/]+\/[^/]+)(?=\/|$)/.exec(path)?.[0]
}

export function checkMounted(available: typeof folderAvailable) {
  const mounts = new Map<string, Promise<boolean>>()
  return async (path: string) => {
    const mount = mountPoint(path)
    if (mount) {
      if (!mounts.has(mount)) mounts.set(mount, available(mount))
      const online = await mounts.get(mount)!
      if (!online || mount === path) return online
    }
    return available(path)
  }
}

// A sleeping network mount can pin a stat call even after a timeout. Isolate
// probes from Node's filesystem pool and never wait for a stuck process to exit.
const running = new Map<string, Promise<boolean>>()
let active = 0

export function folderAvailable(path: string): Promise<boolean> {
  const prior = running.get(path)
  if (prior) return prior
  if (active >= 16) return Promise.resolve(false)
  const check = new Promise<boolean>(resolve => {
    const child = spawn(process.platform === 'darwin' ? '/bin/test' : '/usr/bin/test', ['-d', path], {
      cwd: '/', shell: false, stdio: 'ignore',
    })
    active++
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      child.unref()
      resolve(false)
    }, 1_500)
    child.on('error', () => resolve(false))
    child.once('close', code => {
      active--
      clearTimeout(timer)
      resolve(code === 0)
    })
  }).finally(() => running.delete(path))
  running.set(path, check)
  return check
}

export async function requireFolder(path: string) {
  if (!await folderAvailable(path)) throw new SourceError('disconnected')
}
