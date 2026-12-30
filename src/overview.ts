import { hash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Group, Project } from './config.ts'
import { matches, readSession, type Workspace } from './herdr.ts'
import type { Target } from './open.ts'
import { projectKey } from './paths.ts'
import { createRemotes } from './remotes.ts'
import { SourceError, type Problem } from './run.ts'
import { priority, type State } from './state.ts'
import { readThreads, type Thread, type ThreadList } from './threads.ts'

interface SourceStatus {
  status: 'pending' | 'ok' | 'unavailable' | 'stale'
  asOf: string | null
  /** Why the last read failed, if it did. */
  problem: Problem | null
}

export interface ProjectView {
  id: string
  name: string
  machine?: string
  state: State
  updatedAt: string | null
  threads: Thread[]
  inHerdr: boolean | null
  opens: Project['opens']
  draft: string | null
  t3: SourceStatus
  herdr: SourceStatus | null
}

export interface Overview {
  version: 1
  refreshing: boolean
  localRefreshing?: boolean
  groups: { name: string, projects: ProjectView[] }[]
}

export interface Sample<T> {
  value?: T
  asOf?: number
  failed?: Problem
  checkingSince?: number
}

// After a pause everything is old. While the new read is quick, that is not worth a warning.
function sourceStatus(sample: Sample<unknown>, now: number, updating: boolean): SourceStatus {
  const problem = sample.failed ?? null
  if (sample.asOf === undefined) return { status: problem ? 'unavailable' : 'pending', asOf: null, problem }
  const slow = sample.checkingSince !== undefined && now - sample.checkingSince >= 1_000
  return {
    status: sample.failed || slow || (!updating && now - sample.asOf > 25_000) ? 'stale' : 'ok',
    asOf: new Date(sample.asOf).toISOString(),
    problem,
  }
}

// A failed read changes neither the value nor its timestamp.
async function update<T>(samples: Map<string, Sample<T>>, read: (key: string) => Promise<T>, now: () => number) {
  const queue = samples.entries()
  async function worker() {
    for (const [key, sample] of queue) {
      sample.checkingSince = now()
      try {
        sample.value = await read(key)
        sample.asOf = now()
        sample.failed = undefined
      } catch (error) {
        sample.failed = error instanceof SourceError ? error.problem : 'unreachable'
      } finally {
        sample.checkingSince = undefined
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
}

export const projectId = (path: string, machine?: string) => hash('sha256', projectKey(path, machine)).slice(0, 20)

export function createOverview(groups: Group[], sources = { readThreads, readSession }, now = Date.now, remotes = createRemotes(undefined, now)) {
  const machines = remotes.configure(groups)
  const threads = new Map<string, Sample<ThreadList>>()
  const sessions = new Map<string, Sample<Workspace[]>>()
  for (const project of groups.flatMap(group => group.projects)) {
    if (!project.machine) threads.set(project.path, {})
    if (project.session) sessions.set(project.session, {})
  }

  // Only projects on the same machine can supply a missing environment.
  function draftLink(project: Project, sample: Sample<ThreadList>, samples: Map<string, Sample<ThreadList>>) {
    const id = sample.value?.project ?? project.t3
    if (!id) return null
    let environment = project.machine?.environment ? encodeURIComponent(project.machine.environment) : sample.value?.environment
    if (!environment) {
      const known = new Set([...samples.values()].flatMap(item => item.value?.environment ? [item.value.environment] : []))
      if (known.size === 1) environment = known.values().next().value
    }
    return environment ? `t3code://new/draft?environmentId=${environment}&projectId=${encodeURIComponent(id)}` : null
  }

  function projectView(project: Project, time: number): ProjectView {
    const machine = project.machine && machines.get(project.machine.name)
    const samples = machine ? machine.samples : threads
    const sample = samples.get(project.path)!
    const session = project.session ? sessions.get(project.session) : undefined
    const workspaces = session?.value?.filter(ws => matches(project, ws))
    const updating = machine ? sample.checkingSince !== undefined : !!pending && time - started! < 10_000
    const states: State[] = [sample.value?.state ?? null]
    if (session) states.push(...(workspaces ? workspaces.map(ws => ws.state) : [null]))
    return {
      id: projectId(project.path, project.machine?.name),
      ...(project.machine && { machine: project.machine.name }),
      name: project.name,
      state: priority(states),
      updatedAt: sample.value?.updatedAt ?? null,
      threads: sample.value?.threads ?? [],
      inHerdr: workspaces ? workspaces.length > 0 : null,
      opens: project.opens,
      draft: draftLink(project, sample, samples),
      t3: sourceStatus(sample, time, updating),
      herdr: session ? sourceStatus(session, time, updating) : null,
    }
  }

  let pending: Promise<void> | undefined
  let started: number | undefined
  function refreshLocal() {
    if (!pending && (started === undefined || now() - started >= 14_000)) {
      started = now()
      pending = Promise.all([
        update(threads, sources.readThreads, now),
        update(sessions, sources.readSession, now),
      ]).then(() => { pending = undefined })
    }
    return pending
  }

  async function refresh() {
    await Promise.all([refreshLocal(), remotes.refresh()])
  }

  function snapshot(): Overview {
    const time = now()
    return {
      version: 1,
      refreshing: !!pending || remotes.refreshing,
      ...(machines.size && pending ? { localRefreshing: true } : {}),
      groups: groups.map(group => ({
        name: group.name,
        projects: group.projects.map(project => projectView(project, time)),
      })),
    }
  }

  async function get() {
    const cold = started === undefined
    const running = refreshLocal()
    remotes.refresh()
    // Wait briefly for data on the first request, answer at once afterwards.
    if (cold && running) await Promise.race([running, delay(500, undefined, { ref: false })])
    return snapshot()
  }

  /** Only a visible local folder may reach an app command on this computer. */
  function locate(id: string): Target | null {
    const project = groups.flatMap(group => group.projects).find(item => !item.machine && projectId(item.path) === id)
    if (!project) return null
    const { path, session } = project
    const workspace = session && sessions.get(session)?.value?.find(ws => matches(project, ws))?.id
    return { path, ...(session && { session }), ...(workspace && { workspace }) }
  }
  return { get, refresh, refreshLocal, snapshot, locate, stop: remotes.stop }
}
