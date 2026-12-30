import { statSync } from 'node:fs'
import { catalog, readSettings, type Settings } from './config.ts'
import { readSession } from './herdr.ts'
import { saveSettings } from './init.ts'
import type { Log } from './log.ts'
import { createOverview, type Overview } from './overview.ts'
import { createRemotes } from './remotes.ts'
import { readThreads } from './threads.ts'

export interface Live {
  settings: Settings
  overview: ReturnType<typeof createOverview>
  configError: boolean
  editor?: { memory: boolean, save: (draft: Settings) => void }
}

export interface Snapshot extends Overview {
  demo: boolean
  machines?: boolean
  linksOnly?: boolean
  canEdit: boolean
  editRevision?: string
  herdr: boolean
  configError: boolean
  /** Setup hint when there are no projects to show or restore. */
  setup: string | null
}

export function fixed(settings: Settings, overview = createOverview(catalog(settings), { readThreads, readSession })): () => Live {
  const live = { settings, overview, configError: false }
  return () => live
}

/** Reloads the configuration when the file changes, so `init` needs no restart. */
export function watched(file: string, log: Log): () => Live {
  const remotes = createRemotes()
  const stamp = () => {
    const stats = statSync(file, { throwIfNoEntry: false })
    return stats ? `${stats.mtimeMs}:${stats.size}:${stats.ino}` : ''
  }
  function load(): Live {
    const { settings, raw } = readSettings(file)
    return {
      settings, configError: false,
      overview: createOverview(catalog(settings), { readThreads, readSession }, Date.now, remotes),
      editor: { memory: false, save: draft => saveSettings(file, raw, draft) },
    }
  }
  let seen = stamp()
  let live = load()
  return () => {
    const next = stamp()
    if (next !== seen) {
      seen = next
      try {
        live = load()
      } catch {
        log('config')
        live = { ...live, configError: true }
      }
    }
    return live
  }
}
