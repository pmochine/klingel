import { randomUUID } from 'node:crypto'
import { ordered, type GroupEntry, type ProjectEntry, type Settings } from './config.ts'
import { updateEntry, type Changes } from './manage.ts'
import { projectId as viewId } from './overview.ts'
import { projectPath } from './paths.ts'

// IDs belong to one revision. They reveal neither a folder nor an external project ID.
const revisions = new WeakMap<Settings, string>()

export function revision(settings: Settings) {
  let value = revisions.get(settings)
  if (!value) {
    value = randomUUID()
    revisions.set(settings, value)
  }
  return value
}

const groupId = (g: number) => 'g' + g
const projectId = (g: number, p: number) => 'p' + g + '.' + p

function display(id: string, entry: GroupEntry | ProjectEntry) {
  return { id, name: entry.name, hidden: entry.hidden === true }
}

// Match the order of the normal list while keeping the original indexes for writing.
function indexed<T extends GroupEntry | ProjectEntry>(entries: T[]) {
  return ordered(entries.map((entry, index) => ({ entry, index, order: entry.order })))
}

export function names(settings: Settings, token: string) {
  return {
    token, revision: revision(settings),
    groups: indexed(settings.groups).map(({ entry: group, index: g }) => ({
      ...display(groupId(g), group),
      projects: indexed(group.projects).map(({ entry: project, index: p }) => ({
        ...display(projectId(g, p), project),
        ...(settings.machines?.length && { machine: project.machine ?? null }),
        viewId: group.hidden || project.hidden ? undefined : viewId(projectPath(project.path, project.machine), project.machine),
      })),
    })),
  }
}

export type Names = ReturnType<typeof names>

const fields = new Set(['revision', 'id', 'name', 'groupId', 'hidden'])

/** Resolve every ID from the current configuration. Never use a browser value as a path or a key to write. */
export function editNames(settings: Settings, body: Record<string, unknown>) {
  if (Object.keys(body).some(key => !fields.has(key)) || typeof body.id !== 'string') return null
  const draft = structuredClone(settings)
  const { groups } = draft
  const changes: Changes = {}
  if ('name' in body) {
    if (typeof body.name !== 'string' || body.name.length > 120
      || /[\p{Cc}\p{Cs}\p{Bidi_Control}\\/]/u.test(body.name) || /^\.{1,2}$/.test(body.name.trim())) return null
    changes.name = body.name.trim()
  }
  if ('hidden' in body) {
    if (typeof body.hidden !== 'boolean') return null
    changes.hidden = body.hidden
  }
  if ('groupId' in body) {
    const target = groups.find((_, g) => groupId(g) === body.groupId)
    if (!target) return null
    changes.target = target
  }
  if (!Object.keys(changes).length) return null
  for (const [g, group] of groups.entries()) {
    if (body.id === groupId(g)) {
      if (changes.target) return null
      updateEntry(draft, { group }, changes)
      return { draft, id: body.id }
    }
    const project = group.projects.find((_, p) => projectId(g, p) === body.id)
    if (project) {
      updateEntry(draft, { group, project }, changes)
      const target = changes.target ?? group
      return { draft, id: projectId(groups.indexOf(target), target.projects.indexOf(project)) }
    }
  }
  return null
}
