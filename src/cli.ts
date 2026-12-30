import { setTimeout as delay } from 'node:timers/promises'
import { catalog, fold, machineFor, readSettings, record, type Settings } from './config.ts'
import { readSession } from './herdr.ts'
import { fixed } from './live.ts'
import { defaultPort, initCommand } from './meta.ts'
import { openProject, type Open, type Place } from './open.ts'
import { createOverview, projectId, type Overview, type ProjectView } from './overview.ts'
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
    if (row.group !== group) lines.push((lines.length ? '\n' : '') + (group = row.group))
    const machine = row.machine ? ' · ' + row.machine : ''
    const old = row.machine && row.t3.status === 'stale' ? ' · stale' : ''
    const offline = row.machine && row.t3.status === 'unavailable' ? ' · offline' : ''
    lines.push(`  ${row.name}${machine} · ${row.state ? words[row.state] : 'unknown'}${old}${offline} · ${row.machine ? row.path : shortPath(row.path)}`)
    for (const thread of row.threads) lines.push(`    chat "${thread.title}" · ${thread.id}`)
  }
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
async function fromServer(port: number): Promise<Overview | null> {
  try {
    for (let round = 0; ; round++) {
      const response = await fetch(`http://127.0.0.1:${port}/api/projects`, { signal: AbortSignal.timeout(5_000) })
      const data: unknown = await response.json()
      if (!record(data) || data.version !== 1 || data.demo !== false || !Array.isArray(data.groups)) return null
      // A list waits for fresh data.
      if (!data.refreshing || round === 40) return data as unknown as Overview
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
}

export async function command(name: 'list' | 'path' | 'open', text: string, options: CommandOptions = {}) {
  const settings = options.settings ?? readSettings().settings
  const machine = options.machine === undefined ? undefined : machineFor(settings, options.machine)?.name
  const entries = catalog(settings).flatMap(group => group.projects.map(project => ({ ...project, group: group.name })))
    .filter(project => options.machine === undefined || project.machine?.name === machine)
  if (!entries.length) throw new Error('No projects yet. Run: ' + initCommand)
  const none = () => new Error(`No project matches "${text}".`)

  if (name === 'list') {
    let data = await fromServer(settings.port ?? defaultPort)
    if (!data) {
      const { overview } = fixed(settings)()
      await overview.refresh()
      data = overview.snapshot()
    }
    const all = collect(settings, data).filter(row => options.machine === undefined || row.machine === machine)
    const rows = text ? find(all, text) : all
    if (!rows.length) throw none()
    return options.json ? JSON.stringify(rows, null, 2) : describe(rows)
  }

  const matching = find(entries, text)
  if (!matching.length) throw none()
  if (matching.length > 1) throw new Error('Several projects match: ' + matching.map(row => `${row.group}/${row.name} (--machine ${row.machine?.name ?? 'local'})`).join(', '))
  const [project] = matching
  if (name === 'path') return project!.path

  if (project!.machine) throw new Error('Remote projects need a T3 Code environment link.')
  if (options.herdr && !settings.herdr) throw new Error('herdr is not enabled. Set "herdr": true in the configuration.')
  const place: Place = options.herdr ? 'herdr' : project!.opens
  let target = { path: project!.path }
  if (place === 'herdr') {
    // Only this project is read, to find its workspace.
    const overview = createOverview([{ name: project!.group, projects: [project!] }], { readThreads, readSession })
    await overview.refresh()
    target = overview.locate(overview.snapshot().groups[0]!.projects[0]!.id)!
  }
  const open = options.open ?? ((where, to) => openProject(where, to, { cmux: settings.cmux }))
  await open(place, target).catch(() => {
    throw new Error(`Could not open ${project!.name}. Is ${place === 't3' ? 'the T3 Code desktop app' : 'the herdr session'} running?`)
  })
  return `${project!.name} is open in ${place === 't3' ? 'T3 Code' : 'herdr'}.`
}
