import { readFile, stat } from 'node:fs/promises'
import { catalog, parseSettings, readSettings, type Settings } from './config.ts'
import { folderAvailable } from './disk.ts'
import { followed, listProjects, unseenChats } from './follow.ts'
import { saveSettings } from './init.ts'
import type { Log } from './log.ts'
import { createOverview, type Overview, type Sample } from './overview.ts'
import { createRemotes } from './remotes.ts'
import type { T3Session } from './t3.ts'
import { markDone, readThreads, type ThreadList } from './threads.ts'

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
  configError: boolean
  /** Setup hint when there are no projects to show or restore. */
  setup: string | null
}

export function fixed(settings: Settings, overview = createOverview(catalog(settings))): () => Live {
  const live = { settings, overview, configError: false }
  return () => live
}

/** Reloads the configuration when the file changes, so `init` needs no restart. */
export function watched(file: string, log: Log, session?: T3Session, list = listProjects, now = Date.now, unseen = unseenChats) {
  const remotes = createRemotes(undefined, Date.now, session)
  const history = new Map<string, Sample<ThreadList>>()
  const sources = {
    available: folderAvailable,
    async readThreads(path: string) {
      const result = await readThreads(path)
      return result.threads.length ? markDone(result, await unseen().catch(() => new Set<string>())) : result
    },
  }
  function load({ settings, raw }: ReturnType<typeof readSettings>): Live {
    return {
      settings, configError: false,
      overview: createOverview(catalog(settings), settings.t3Projects ? sources : undefined, Date.now, remotes, history),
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
    void look()
    return live
  }
  // Runs beside the answer. The next reload notices the changed file.
  let lastLook: number | undefined
  let looking = false
  let failed = false
  async function look() {
    const { settings } = live
    const raw = previous
    if (!settings.t3Projects || live.configError || looking || (lastLook !== undefined && now() - lastLook < 30_000)) return
    looking = true
    lastLook = now()
    try {
      const draft = await followed(settings, await list())
      // An edit in the meantime wins. The next look starts from it.
      if (draft && raw === previous) saveSettings(file, raw, draft)
      failed = false
    } catch {
      if (!failed) log('projects')
      failed = true
    } finally {
      looking = false
    }
  }
  let pending: Promise<Live> | undefined
  return Object.assign(() => live, {
    current: () => pending ??= reload().finally(() => { pending = undefined }),
  })
}
