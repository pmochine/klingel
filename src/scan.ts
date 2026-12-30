import { fork } from 'node:child_process'
import { lstatSync, opendirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { label } from './config.ts'
import { canonical } from './paths.ts'

export const scanDepth = 4
export const scanLimit = 20_000
export const entryLimit = 100_000
export const skipped = [
  'node_modules', 'vendor', 'worktrees', 'Library', 'Applications', 'System', 'Network', 'Volumes',
  'private', 'dev', 'proc', 'sys', 'lost+found', 'Trash', '$RECYCLE.BIN', 'System Volume Information',
  'Backups.backupdb', 'Time Machine Backups', 'Time Machine', 'Previous Systems', 'Recovery',
]
export const backups = ['.backupdb', '.sparsebundle', '.backup', '.inProgress', '.timemachine', '.backupbundle']

export function skip(name: string) {
  return name.startsWith('.') || skipped.includes(name) || backups.some(suffix => name.endsWith(suffix))
}

export interface Scan {
  repositories: string[]
  activity: Record<string, number>
  visited: number
  truncated: boolean
  unreadable: number
  clipped: number
}

function modified(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0
  } catch {
    return 0
  }
}

// Only the CLI scan worker runs this walk. No shell, Git command or file contents.
export function findRepositories(root: string, maxFolders = scanLimit, depth = scanDepth, progress?: (n: number) => void) {
  const result: Scan = { repositories: [], activity: {}, visited: 0, truncated: false, unreadable: 0, clipped: 0 }
  const deadline = Date.now() + 25_000
  let entries = 0
  let size = 0
  let reported = Date.now()
  function walk(folder: string, level: number) {
    if (result.visited >= maxFolders || Date.now() > deadline) {
      result.truncated = true
      return
    }
    result.visited++
    if (result.visited % 1000 === 0 || Date.now() - reported >= 1000) {
      progress?.(result.visited)
      reported = Date.now()
    }
    const children: string[] = []
    try {
      const git = lstatSync(join(folder, '.git'), { throwIfNoEntry: false })
      if (git) {
        if (!git.isDirectory()) return
        size += Buffer.byteLength(folder)
        if (size > 3 * 1024 * 1024) { result.truncated = true; return }
        result.repositories.push(folder)
        result.activity[folder] = Math.max(...['logs/HEAD', 'index', 'HEAD'].map(name =>
          modified(join(folder, '.git', name)))) || modified(folder)
        return
      }
      const dir = opendirSync(folder)
      try {
        for (let entry; (entry = dir.readSync());) {
          if (++entries > entryLimit || Date.now() > deadline) { result.truncated = true; break }
          const name = entry.name
          if (!entry.isDirectory() || skip(name) || !label(name)) continue
          if (level >= depth) result.clipped++
          else if (children.length < maxFolders) children.push(name)
          else result.truncated = true
        }
      } finally {
        dir.closeSync()
      }
    } catch {
      result.unreadable++
      return
    }
    for (const name of children.sort((a, b) => a.localeCompare(b, 'en'))) {
      if (result.visited >= maxFolders || entries > entryLimit || Date.now() > deadline) { result.truncated = true; break }
      walk(join(folder, name), level + 1)
    }
  }
  walk(canonical(resolve(root)), 0)
  return result
}

/** Bound both scanning and resolving saved aliases, even on sleeping drives. */
function worker<T>(args: string[], progress: (count: number) => void, paths?: string[]) {
  return new Promise<T | null>((resolve, reject) => {
    const file = new URL(import.meta.url.endsWith('.ts') ? './scan-child.ts' : './scan-child.js', import.meta.url)
    const child = fork(file, args, { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    let checked = 0
    const heartbeat = setInterval(() => progress(checked), 5_000)
    function terminate() {
      stop()
      if (child.connected) child.disconnect()
      child.kill('SIGKILL')
      child.unref()
    }
    const timer = setTimeout(() => {
      terminate()
      reject(new Error('Timed out'))
    }, 30_000)
    child.on('message', (message: number | T | null) => {
      if (typeof message === 'number') { checked = message; progress(message) }
      else {
        if (paths && Array.isArray(message) && message.includes(null)) terminate()
        resolve(message)
      }
    })
    function stop() {
      clearTimeout(timer)
      clearInterval(heartbeat)
    }
    child.once('error', () => { stop(); reject(new Error('Cannot start scan')) })
    child.once('exit', () => { stop(); resolve(null) })
    if (paths) child.send(paths)
  })
}

export function scanFolder(root: string, depth: number, progress: (count: number) => void) {
  return worker<Scan>([root, String(depth)], progress)
}

export async function resolveAliases(paths: string[]) {
  if (!paths.length) return new Map<string, string>()
  const keys = await worker<(string | null)[]>([], () => console.error('Checking saved folders …'), paths)
  if (!keys || keys.length !== paths.length) throw new Error('Could not check existing folders. Nothing changed.')
  if (keys.includes(null)) console.error('Some folder checks timed out. Comparing those paths as written. Check for duplicates.')
  return new Map(paths.map((path, i) => [path, keys[i] ?? path]))
}
