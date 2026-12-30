import { statSync } from 'node:fs'
import { catalog, readSettings, type Settings } from './config.ts'
import { readSession } from './herdr.ts'
import type { Log } from './log.ts'
import { createOverview, type Overview } from './overview.ts'
import { readThreads } from './threads.ts'

export interface Live {
  settings: Settings
  overview: ReturnType<typeof createOverview>
  configError: boolean
}

export interface Snapshot extends Overview {
  demo: boolean
  herdr: boolean
  configError: boolean
  /** Command to show while there are no projects. */
  setup: string | null
}

export function fixed(settings: Settings, overview = createOverview(catalog(settings), { readThreads, readSession })): () => Live {
  const live = { settings, overview, configError: false }
  return () => live
}

/** Reloads the configuration when the file changes, so `init` needs no restart. */
export function watched(file: string, log: Log): () => Live {
  const stamp = () => {
    const stats = statSync(file, { throwIfNoEntry: false })
    return stats ? `${stats.mtimeMs}:${stats.size}:${stats.ino}` : ''
  }
  let seen = stamp()
  let live = fixed(readSettings(file).settings)()
  return () => {
    const next = stamp()
    if (next !== seen) {
      seen = next
      try {
        live = fixed(readSettings(file).settings)()
      } catch {
        log('config')
        live = { ...live, configError: true }
      }
    }
    return live
  }
}
