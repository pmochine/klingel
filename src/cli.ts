import { setTimeout as delay } from 'node:timers/promises'
import { draftLink, threadLink } from '../public/links.js'
import { catalog, clean, fold, machineFor, readSettings, record, type Settings } from './config.ts'
import { requireFolder } from './disk.ts'
import { readSession } from './herdr.ts'
import { approvalGuide, defaultPort, initCommand } from './meta.ts'
import { headless, openLink, openProject, type Open, type Place } from './open.ts'
import { createOverview, projectId, type Overview, type ProjectView } from './overview.ts'
import { createRemotes, remoteWait } from './remotes.ts'
import type { T3Session } from './t3.ts'
import { shortPath } from './paths.ts'
import { readThreads } from './threads.ts'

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

export function collect(settings: Settings, data: Overview): Row[] {
  const paths = new Map(catalog(settings).flatMap(group => group.projects.map(project =>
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

async function list(settings: Settings, selected?: string, session?: T3Session) {
  const machine = selected === undefined ? undefined : machineFor(settings, selected)?.name
  const match = (row: ProjectView) => selected === undefined || row.machine === machine
  const groups = catalog(settings).map(group => ({
    ...group, projects: group.projects.filter(row => selected === undefined || row.machine?.name === machine),
  }))
  const entries = groups.flatMap(group => group.projects)
  const local = entries.some(item => !item.machine)
  const mixed = local && entries.some(item => item.machine)
  const deadline = Date.now() + 2_000
  const ready = (data: Overview) => {
    if (!settings.machines?.length || (data.localRefreshing && !machine)) return false
    if (mixed && Date.now() >= deadline) return true
    return data.groups.every(group => group.projects.every(row => !match(row) || row.t3.status !== 'pending'))
  }
  // A full remote-only list can need several waves of four SSH batches.
  const wait = local ? undefined : remoteWait(new Set(entries.map(item => item.machine)).size)
  let data = await fromServer(settings.port ?? defaultPort, ready, wait)
  // A login service cannot approve linked reads. A terminal can use a
  // separate, short-lived grant without changing the service or its port.
  if (!data || (session && data.groups.some(group => group.projects.some(row => match(row) && row.t3.problem === 'approval')))) {
    if (session && entries.some(item => item.machine?.via === 't3')) {
      try {
        await session.login(settings.t3Port, 'linked')
      } catch (error) {
        if (entries.every(item => item.machine?.via === 't3')) throw error
        console.error(error instanceof Error ? error.message : approvalGuide)
      }
    }
    const overview = createOverview(groups, undefined, Date.now, createRemotes(undefined, Date.now, session))
    const reading = overview.refresh()
    if (mixed) {
      // A slow remote must not hold up the local list.
      await Promise.all([overview.refreshLocal(), Promise.race([reading, delay(2_000, undefined, { ref: false })])])
    } else await reading
    data = overview.snapshot()
    overview.stop()
  }
  return collect(settings, data).filter(match)
}

const hint = 'If T3 Code does not know this machine, add it in Settings > Environments.'

async function openByLink(settings: Settings, id: string, machine: string | undefined, options: CommandOptions) {
  const find = (data: Overview) => data.groups.flatMap(group => group.projects).find(row => row.id === id)
  const cached = await fromServer(settings.port ?? defaultPort, data => find(data)?.t3.status !== 'pending')
  let row = cached && find(cached)
  if (!row || (options.session && row.t3.problem === 'approval')) {
    // Read siblings in the same batch. Their links can supply this machine's environment ID.
    const groups = catalog(settings).map(group => ({
      ...group, projects: group.projects.filter(project => project.machine?.name === machine),
    }))
    if (machine && machineFor(settings, machine)?.via === 't3') await options.session?.login(settings.t3Port, 'linked')
    const overview = createOverview(groups, undefined, Date.now, createRemotes(undefined, Date.now, options.session))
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
  const machine = options.machine === undefined ? undefined : machineFor(settings, options.machine)?.name
  const entries = catalog(settings).flatMap(group => group.projects.map(project => ({ ...project, group: group.name })))
    .filter(project => options.machine === undefined || project.machine?.name === machine)
  if (!entries.length) throw new Error('No projects yet. Run: ' + initCommand)
  const none = () => new Error(`No project matches "${text}".`)

  if (name === 'list') {
    const all = await list(settings, options.machine, options.json ? undefined : options.session)
    const rows = text ? find(all, text) : all
    if (!rows.length) throw none()
    return options.json ? JSON.stringify(rows, null, 2) : describe(rows)
  }

  const matching = find(entries, text)
  if (!matching.length) throw none()
  if (matching.length > 1) throw new Error('Several projects match: ' + matching.map(row => `${row.group}/${row.name} (--machine ${row.machine?.name ?? 'local'})`).join(', '))
  const [project] = matching
  if (name === 'path') return project!.path

  if (!project!.machine && !options.open) await requireFolder(project!.path)
  if (project!.machine && options.herdr) throw new Error('herdr is only available for local projects.')
  if (project!.machine || (!options.herdr && project!.opens === 't3' && !options.open && (options.linksOnly ?? headless()))) {
    const machine = project!.machine?.name
    return openByLink(settings, projectId(project!.path, machine), machine, options)
  }
  if (options.herdr && !settings.herdr) throw new Error('herdr is not enabled. Set "herdr": true in the configuration.')
  const place: Place = options.herdr ? 'herdr' : project!.opens
  let target = { path: project!.path }
  if (place === 'herdr') {
    // Only this project is read, to find its workspace.
    const overview = createOverview([{ name: project!.group, projects: [project!] }], { readThreads, readSession })
    await overview.refresh()
    target = overview.locate(overview.snapshot().groups[0]!.projects[0]!.id)!
    overview.stop()
  }
  const open = options.open ?? ((where, to) => openProject(where, to, { cmux: settings.cmux }))
  await open(place, target).catch(() => {
    throw new Error(`Could not open ${project!.name}. Is ${place === 't3' ? 'the T3 Code desktop app' : 'the herdr session'} running?`)
  })
  return `${project!.name} is open in ${place === 't3' ? 'T3 Code' : 'herdr'}.`
}
