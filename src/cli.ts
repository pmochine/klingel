import { setTimeout as delay } from 'node:timers/promises'
import { draftLink, threadLink } from '../public/links.js'
import { catalog, clean, fold, machineFor, readSettings, record, type Group, type Project, type Settings } from './config.ts'
import { requireFolder } from './disk.ts'
import { matches, readSession } from './herdr.ts'
import { approvalGuide, defaultPort, initCommand } from './meta.ts'
import { headless, openLink, openProject, type Open, type Place, type Target } from './open.ts'
import { createOverview, projectId, type Overview, type ProjectView } from './overview.ts'
import { createRemotes, remoteWait } from './remotes.ts'
import type { T3Session } from './t3.ts'
import { shortPath } from './paths.ts'

const words = { needs_input: 'needs you', working: 'working', to_review: 'to review', quiet: 'quiet' }

export interface Row extends ProjectView {
  group: string
  path: string
}

/** An exact name wins over partial matches. Case does not matter. */
export function find<T extends { name: string, group: string, path?: string }>(rows: T[], text: string) {
  const query = fold(text)
  const exact = rows.filter(row => fold(row.name) === query || fold(row.group + '/' + row.name) === query || row.path === text)
  return exact.length ? exact : rows.filter(row => fold(row.name).includes(query) || fold(row.group).includes(query))
}

export function describe(rows: Row[]) {
  const lines: string[] = []
  let group = ''
  for (const row of rows) {
    if (row.group !== group) lines.push((lines.length ? '\n' : '') + clean(group = row.group))
    const machine = row.machine ? ' · ' + row.machine : ''
    const pending = row.machine && row.t3.status === 'pending' ? ' · checking' : ''
    const old = row.t3.status === 'stale' ? ' · stale' : ''
    const issue = row.t3.problem === 'missing' ? (row.machine ? ' · t3 not found in the SSH session PATH' : ' · t3 not found on PATH')
      : row.t3.problem === 'approval' ? ' · sign-in needed'
      : row.t3.problem === 'disconnected' ? ' · not connected'
      : row.machine && row.t3.problem === 'unreachable' ? ' · could not read chats' : ''
    lines.push(clean(`  ${row.name}${machine} · ${row.state ? words[row.state] : 'unknown'}${old}${issue}${pending} · ${row.machine ? row.path : shortPath(row.path)}`))
    for (const thread of row.threads) lines.push(clean(`    chat "${thread.title}" · ${thread.id}`))
  }
  if (rows.some(row => row.t3.problem === 'approval')) lines.push('', approvalGuide)
  return lines.join('\n')
}

export function collect(groups: Group[], data: Overview): Row[] {
  const paths = new Map(groups.flatMap(group => group.projects.map(project =>
    [projectId(project.path, project.machine?.name), project.path] as const)))
  return data.groups.flatMap(group => group.projects.flatMap(project => {
    const path = paths.get(project.id)
    return path ? [{ ...project, group: group.name, path }] : []
  }))
}

/** The state of a running server, or null if there is none to ask. */
async function fromServer(port: number, ready: (data: Overview) => boolean, wait = 20_000): Promise<Overview | null> {
  const end = Date.now() + wait
  try {
    for (;;) {
      const response = await fetch(`http://127.0.0.1:${port}/api/projects`, { signal: AbortSignal.timeout(5_000), redirect: 'error' })
      if (!response.ok) return null
      const data: unknown = await response.json()
      if (!record(data) || data.version !== 1 || data.demo !== false || !Array.isArray(data.groups)) return null
      const view = data as unknown as Overview
      if (!view.refreshing || ready(view) || Date.now() >= end) return view
      await delay(500)
    }
  } catch {
    return null
  }
}

export interface CommandOptions {
  json?: boolean
  machine?: string
  herdr?: boolean
  settings?: Settings
  open?: Open
  openLink?: (link: string) => Promise<void>
  linksOnly?: boolean
  session?: T3Session
}

function onMachine(groups: Group[], machine?: string) {
  return groups.map(group => ({ ...group, projects: group.projects.filter(item => item.machine?.name === machine) }))
}

async function list(settings: Settings, groups: Group[], session?: T3Session) {
  const entries = groups.flatMap(group => group.projects)
  const machines = new Set(entries.map(item => item.machine?.name))
  const match = (row: ProjectView) => machines.has(row.machine)
  const local = machines.has(undefined)
  const mixed = local && machines.size > 1
  const deadline = Date.now() + 2_000
  const ready = (data: Overview) => {
    if (!settings.machines?.length || (data.localRefreshing && local)) return false
    if (mixed && Date.now() >= deadline) return true
    return data.groups.every(group => group.projects.every(row => !match(row) || row.t3.status !== 'pending'))
  }
  // A full remote-only list can need several waves of four SSH batches.
  const wait = local ? undefined : remoteWait(machines.size)
  let data = await fromServer(settings.port ?? defaultPort, ready, wait)
  // Never hold local or SSH results behind an interactive sign-in.
  const canPrompt = session && entries.every(item => item.machine?.via === 't3')
  if (!data || (canPrompt && data.groups.some(group => group.projects.some(row => match(row) && row.t3.problem === 'approval')))) {
    if (canPrompt) await session.login(settings.t3Port, 'linked')
    const overview = createOverview(groups, undefined, Date.now, createRemotes(undefined, Date.now, session))
    const reading = overview.refresh()
    if (mixed) {
      // A slow remote must not hold up the local list.
      await Promise.all([overview.refreshLocal(), Promise.race([reading, delay(2_000, undefined, { ref: false })])])
    } else await reading
    data = overview.snapshot()
    overview.stop()
  }
  return collect(groups, data)
}

const hint = 'If T3 Code does not know this machine, add it in Settings > Environments.'

async function openByLink(settings: Settings, groups: Group[], project: Project, options: CommandOptions) {
  const id = projectId(project.path, project.machine?.name)
  const find = (data: Overview) => data.groups.flatMap(group => group.projects).find(row => row.id === id)
  const cached = await fromServer(settings.port ?? defaultPort, data => find(data)?.t3.status !== 'pending')
  let row = cached && find(cached)
  if (!row || (options.session && row.t3.problem === 'approval')) {
    // Read siblings in the same batch. Their links can supply this machine's environment ID.
    const siblings = onMachine(groups, project.machine?.name)
    if (project.machine?.via === 't3') await options.session?.login(settings.t3Port, 'linked')
    const overview = createOverview(siblings, undefined, Date.now, createRemotes(undefined, Date.now, options.session))
    await overview.refresh()
    row = find(overview.snapshot())
    overview.stop()
  }
  if (!row) throw new Error('Project no longer listed.')
  if (row.t3.problem === 'approval') throw new Error(approvalGuide)
  if (row.t3.problem === 'disconnected') throw new Error('Not connected. Reconnect the drive or computer.')
  const threads = row.threads.toSorted((a, b) => Number(b.state === 'needs_input') - Number(a.state === 'needs_input'))
  const link = threads.length ? threads.map(thread => threadLink(thread.link, thread.id, true)).find(Boolean) : draftLink(row.draft)
  if (!link) throw new Error(`Could not open ${row.name}. No chat or draft link is available. ${hint}`)
  if (options.linksOnly ?? (!options.openLink && headless())) return `Open on your laptop: ${link}\n${hint}`
  try {
    await (options.openLink ?? openLink)(link)
  } catch {
    throw new Error(`Could not open ${row.name} in T3 Code. ${hint}`)
  }
  return `Opening ${row.name} in T3 Code. ${hint}`
}

export async function command(name: 'list' | 'path' | 'open', text: string, options: CommandOptions = {}) {
  const settings = options.settings ?? readSettings().settings
  let groups = catalog(settings)
  if (options.machine !== undefined) groups = onMachine(groups, machineFor(settings, options.machine)?.name)
  if (!groups.some(group => group.projects.length)) throw new Error('No projects yet. Run: ' + initCommand)
  const none = () => new Error(`No project matches "${text}".`)

  const entries = groups.flatMap(group => group.projects.map(project => ({ ...project, group: group.name })))
  const matching = text ? find(entries, text) : entries
  const [project] = matching
  if (!project) throw none()

  if (name === 'list') {
    if (text) {
      // Sibling chats can still supply an empty project's environment ID.
      const machines = new Set(matching.map(item => item.machine))
      groups = groups.map(group => ({ ...group, projects: group.projects.filter(item => machines.has(item.machine)) }))
    }
    const all = await list(settings, groups, options.json ? undefined : options.session)
    const rows = text ? find(all, text) : all
    if (!rows.length) throw none()
    return options.json ? JSON.stringify(rows, null, 2) : describe(rows)
  }
  if (matching.length > 1) throw new Error('Several projects match: ' + matching.map(row => `${row.group}/${row.name} (--machine ${row.machine?.name ?? 'local'})`).join(', '))
  if (name === 'path') return project.path

  if (!project.machine && !options.open) await requireFolder(project.path)
  if (project.machine && options.herdr) throw new Error('herdr is only available for local projects.')
  if (project.machine || (!options.herdr && project.opens === 't3' && !options.open && (options.linksOnly ?? headless()))) {
    return openByLink(settings, groups, project, options)
  }
  if (options.herdr && !settings.herdr) throw new Error('herdr is not enabled. Set "herdr": true in the configuration.')
  const place: Place = options.herdr ? 'herdr' : project.opens
  const target: Target = { path: project.path }
  if (place === 'herdr' && project.session) {
    target.session = project.session
    const workspaces = await readSession(project.session).catch(() => [])
    target.workspace = workspaces.find(ws => matches(project, ws))?.id
  }
  const open = options.open ?? ((where, to) => openProject(where, to, { cmux: settings.cmux }))
  await open(place, target).catch(() => {
    throw new Error(`Could not open ${project.name}. Is ${place === 't3' ? 'the T3 Code desktop app' : 'the herdr session'} running?`)
  })
  return `${project.name} is open in ${place === 't3' ? 'T3 Code' : 'herdr'}.`
}
