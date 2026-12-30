import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, normalize, sep } from 'node:path'

export function canonical(path: string) {
  try {
    return realpathSync.native(path)
  } catch {
    // Folders that are not mounted right now stay in the overview.
    return normalize(path).replace(/(?<=.)\/$/, '')
  }
}

export function projectPath(path: string) {
  return canonical(path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)
}

export function shortPath(path: string, home = homedir()) {
  return path.startsWith(home + sep) ? '~/' + path.slice(home.length + 1) : path
}
