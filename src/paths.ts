import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, normalize, sep } from 'node:path'

export function canonical(path: string) {
  try {
    return realpathSync.native(path)
  } catch {
    // Folders that are not mounted right now stay in the overview.
    return projectPath(path)
  }
}

// Resolve other machines' paths lexically. Never consult this computer's home or filesystem.
export function projectPath(path: string, machine?: string) {
  // Resolving symlinks here would touch every disk on each page request or edit.
  const value = !machine && path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
  const key = normalize(value).replace(/(?<=.)\/$/, '')
  return machine && key === '~' ? '~/' : key
}

// A local key remains byte-for-byte identical to earlier versions.
export function projectKey(path: string, machine?: string) {
  return machine ? machine + '\0' + path : path
}

export function shortPath(path: string, home = homedir()) {
  return path.startsWith(home + sep) ? '~/' + path.slice(home.length + 1) : path
}
