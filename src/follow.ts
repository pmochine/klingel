import { homedir } from 'node:os'
import { basename, isAbsolute, join, normalize } from 'node:path'
import { fold, label, type GroupEntry, type Settings } from './config.ts'
import { folderAvailable } from './disk.ts'
import { plan } from './init.ts'
import { projectPath, shortPath } from './paths.ts'
import { resolveAliases } from './scan.ts'

export interface ListedProject {
  id: string
  title: string
  path: string
}

export const databasePath = () => join(process.env.T3CODE_HOME?.trim() || join(homedir(), '.t3'), 'userdata/statev2.sqlite')

/**
 * T3 Code has no command that lists its projects without a sign-in, so this opt-in reads one table.
 * The format is private and can change. Any surprise throws and leaves the configuration alone.
 */
export async function listProjects(file = databasePath()): Promise<ListedProject[]> {
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(file, { readOnly: true })
  try {
    database.exec('PRAGMA busy_timeout = 200')
    const rows = database.prepare(`SELECT project_id AS id, title, workspace_root AS path FROM projection_projects
      WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY created_at LIMIT 1000`).all()
    return rows.flatMap(({ id, title, path }) => {
      if (typeof id !== 'string' || !/^[\w:-]{1,256}$/.test(id) || typeof title !== 'string'
        || !label(path) || !isAbsolute(path) || path.length > 4096 || path.split('/').includes('..')
        || !label(basename(normalize(path)))) return []
      return [{ id, title, path: projectPath(path) }]
    })
  } finally {
    database.close()
  }
}

/**
 * IDs of chats with a result newer than the last visit. The t3 command does not report visits.
 * Only IDs and two dates are compared. Any surprise throws, and the chats stay quiet.
 */
export async function unseenChats(file = databasePath()): Promise<Set<string>> {
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(file, { readOnly: true })
  try {
    database.exec('PRAGMA busy_timeout = 200')
    const rows = database.prepare(`SELECT thread_id AS id FROM orchestration_v2_projection_threads AS thread
      WHERE deleted_at IS NULL AND archived_at IS NULL AND json_extract(payload_json, '$.lastVisitedAt') < (
        SELECT CASE WHEN status = 'completed' THEN json_extract(payload_json, '$.completedAt') END
        FROM orchestration_v2_projection_runs WHERE thread_id = thread.thread_id ORDER BY ordinal DESC LIMIT 1)`).all()
    return new Set(rows.flatMap(({ id }) => typeof id === 'string' ? [id] : []))
  } finally {
    database.close()
  }
}

/** "Shop · Website" belongs to an existing group called Shop. */
function namedGroup(groups: GroupEntry[], title: string) {
  const [prefix, ...rest] = title.split(' · ')
  return rest.length ? groups.find(group => !group.hidden && fold(group.name) === fold(prefix!.trim())) : undefined
}

/** A draft with every T3 project that the configuration does not know, or null. Hidden entries count as known. */
export async function followed(settings: Settings, listed: ListedProject[], available = folderAvailable, aliasesFor = resolveAliases) {
  const saved = settings.groups.flatMap(group => group.projects.filter(project => !project.machine).map(project => projectPath(project.path)))
  const exact = new Set(saved)
  const fresh: ListedProject[] = []
  for (const project of listed) if (!exact.has(project.path) && await available(project.path)) fresh.push(project)
  if (!fresh.length) return null
  // Look for links only when a folder seems new. This is rare and can touch every drive.
  const aliases = await aliasesFor([...saved, ...fresh.map(project => project.path)])
  const real = (path: string) => aliases.get(path) ?? path
  const known = new Set(saved.map(real))
  const draft = structuredClone(settings)
  const rest: ListedProject[] = []
  let added = 0
  for (const project of fresh) {
    if (known.has(real(project.path))) continue
    known.add(real(project.path))
    added++
    const group = namedGroup(draft.groups, project.title)
    if (group) group.projects.push({ name: basename(project.path), path: shortPath(project.path), t3: project.id })
    else rest.push(project)
  }
  if (!added) return null
  const planned = plan(draft, rest.map(project => project.path), undefined, aliases)
  for (const { path, entry } of planned.additions) {
    const id = rest.find(project => project.path === path)?.id
    if (id) entry.t3 = id
  }
  return planned.draft
}
