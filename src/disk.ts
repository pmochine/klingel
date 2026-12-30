import { spawn, type ChildProcess } from 'node:child_process'
import { dirname } from 'node:path'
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
const running = new Map<string, { path: string, result: Promise<boolean>, stalled: boolean }>()

export function folderAvailable(path: string): Promise<boolean> {
  const known = mountPoint(path)
  const mount = known ?? path
  const prior = running.get(mount)
  if (prior) {
    // Even simultaneous clicks on different folders can pin only one probe
    // on a shared drive. A missing folder says nothing about its siblings.
    if (prior.path === path || prior.stalled) return prior.result
    return prior.result.then(() => folderAvailable(path))
  }
  if (!known) {
    // A custom share can contain many projects. Allow a second probe so one
    // stuck folder alone cannot suppress a healthy sibling.
    const parent = dirname(path)
    const siblings = [...running.values()].filter(item => dirname(item.path) === parent)
    if (siblings.length >= 2) {
      const active = siblings.find(item => !item.stalled)
      return active ? active.result.then(() => folderAvailable(path)) : Promise.resolve(false)
    }
  }
  if (running.size >= 16) return Promise.resolve(false)
  let resolve!: (online: boolean) => void
  const result = new Promise<boolean>(done => { resolve = done })
  const check = { path, result, stalled: false }
  running.set(mount, check)
  function probe(program: string) {
    let child: ChildProcess
    try {
      child = spawn(program, ['-d', path], { cwd: '/', shell: false, stdio: 'ignore' })
    } catch {
      running.delete(mount)
      resolve(false)
      return
    }
    const timer = setTimeout(() => {
      // Keep the settled promise until close. Even SIGKILL may have to wait
      // for an uninterruptible filesystem operation on this drive.
      check.stalled = true
      child.kill('SIGKILL')
      child.unref()
      resolve(false)
    }, 1_500)
    function finish(code: number | null) {
      clearTimeout(timer)
      running.delete(mount)
      resolve(code === 0)
    }
    child.once('close', finish)
    child.once('error', (error: NodeJS.ErrnoException) => {
      if (check.stalled) return
      child.off('close', finish)
      clearTimeout(timer)
      if (error.code === 'ENOENT' && program !== 'test') probe('test')
      else finish(null)
    })
  }
  probe(process.platform === 'darwin' ? '/bin/test' : '/usr/bin/test')
  return result
}

export async function requireFolder(path: string) {
  if (!await folderAvailable(path)) throw new SourceError('disconnected')
}
