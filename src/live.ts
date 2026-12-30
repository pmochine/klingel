import { readFile, stat } from 'node:fs/promises'
import { catalog, parseSettings, readSettings, type Settings } from './config.ts'
import { readSession } from './herdr.ts'
import { saveSettings } from './init.ts'
import type { Log } from './log.ts'
import { createOverview, type Overview, type Sample } from './overview.ts'
import { createRemotes } from './remotes.ts'
import type { T3Session } from './t3.ts'
import { readThreads, type ThreadList } from './threads.ts'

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
export function watched(file: string, log: Log, session?: T3Session) {
  const remotes = createRemotes(undefined, Date.now, session)
  const history = new Map<string, Sample<ThreadList>>()
  function load({ settings, raw }: ReturnType<typeof readSettings>): Live {
    return {
      settings, configError: false,
      overview: createOverview(catalog(settings), { readThreads, readSession }, Date.now, remotes, history),
      editor: { memory: false, save: draft => saveSettings(file, raw, draft) },
    }
  }
  let seen = ''
  const initial = readSettings(file)
  let previous = initial.raw
  let live = load(initial)
  async function reload() {
    try {
      const stats = await stat(file).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      const next = stats ? `${stats.mtimeMs}:${stats.size}:${stats.ino}` : 'missing'
      if (next !== seen) {
        const raw = stats ? await readFile(file, 'utf8') : null
        seen = next
        if (raw !== previous) {
          const settings = raw === null ? { groups: [] } : parseSettings(raw)
          // configure() keeps unchanged batches and cancels removed machines.
          live.overview.stop({ keepRemotes: true })
          live = load({ settings, raw })
          previous = raw
        } else live.configError = false
      }
    } catch {
      if (!live.configError) log('config')
      live = { ...live, configError: true }
    }
    return live
  }
  let pending: Promise<Live> | undefined
  return Object.assign(() => live, {
    current: () => pending ??= reload().finally(() => { pending = undefined }),
  })
}
