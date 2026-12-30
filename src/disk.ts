import { spawn, type ChildProcess } from 'node:child_process'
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
const stuck = new Set<string>()

export function folderAvailable(path: string): Promise<boolean> {
  const prior = running.get(path)
  if (prior) return prior
  const mount = mountPoint(path) ?? path
  if (stuck.has(mount) || running.size >= 16) return Promise.resolve(false)
  let resolve!: (online: boolean) => void
  const promise = new Promise<boolean>(done => { resolve = done })
  running.set(path, promise)
  function probe(program: string) {
    let child: ChildProcess
    try {
      child = spawn(program, ['-d', path], { cwd: '/', shell: false, stdio: 'ignore' })
    } catch {
      running.delete(path)
      resolve(false)
      return
    }
    let timedOut = false
    const timer = setTimeout(() => {
      // Keep the settled promise until close. Even SIGKILL may have to wait
      // for an uninterruptible filesystem operation on this drive.
      timedOut = true
      stuck.add(mount)
      child.kill('SIGKILL')
      child.unref()
      resolve(false)
    }, 1_500)
    function finish(code: number | null) {
      clearTimeout(timer)
      if (timedOut) stuck.delete(mount)
      running.delete(path)
      resolve(code === 0)
    }
    child.once('close', finish)
    child.once('error', (error: NodeJS.ErrnoException) => {
      if (timedOut) return
      child.off('close', finish)
      clearTimeout(timer)
      if (error.code === 'ENOENT' && program !== 'test') probe('test')
      else finish(null)
    })
  }
  probe(process.platform === 'darwin' ? '/bin/test' : '/usr/bin/test')
  return promise
}

export async function requireFolder(path: string) {
  if (!await folderAvailable(path)) throw new SourceError('disconnected')
}
