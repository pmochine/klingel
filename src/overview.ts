import { hash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Group, Project } from './config.ts'
import { checkMounted, folderAvailable, mountPoint } from './disk.ts'
import { projectKey } from './paths.ts'
import { createRemotes } from './remotes.ts'
import { SourceError, type Problem } from './run.ts'
import type { State } from './state.ts'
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
  draft: string | null
  t3: SourceStatus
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
// A round can take long with many projects. `checked` is the end of the last complete round,
// so a source that was read early in it does not count as old before the next one.
function sourceStatus(sample: Sample<unknown>, now: number, updating: boolean, checked = 0): SourceStatus {
  const problem = sample.failed ?? null
  if (sample.asOf === undefined) return { status: problem ? 'unavailable' : 'pending', asOf: null, problem }
  const slow = sample.checkingSince !== undefined && now - sample.checkingSince >= 3_000
  const old = now - Math.max(sample.asOf, checked) > 25_000
  return {
    status: sample.failed || (old && (slow || !updating)) ? 'stale' : 'ok',
    asOf: new Date(sample.asOf).toISOString(),
    problem,
  }
}

// Visit distinct drives before processing another sibling on the same one.
function interleave<T>(samples: Map<string, T>) {
  const entries = [...samples]
  if (entries.length < 2) return samples
  let root = entries[0]![0].split('/')
  for (const [path] of entries) {
    const pieces = path.split('/')
    const diff = root.findIndex((part, i) => part !== pieces[i])
    if (diff !== -1) root = root.slice(0, diff)
  }
  const counts = new Map<string, number>()
  const ranked = entries.map(entry => {
    const drive = mountPoint(entry[0]) ?? entry[0].split('/')[root.length] ?? ''
    const rank = counts.get(drive) ?? 0
    counts.set(drive, rank + 1)
    return { entry, rank }
  })
  return new Map(ranked.sort((a, b) => a.rank - b.rank).map(item => item.entry))
}

// A failed read changes neither the value nor its timestamp.
async function update<T>(samples: Map<string, Sample<T>>, read: (key: string) => Promise<T>, now: () => number, signal: AbortSignal) {
  const queue = samples.entries()
  async function worker() {
    for (const [key, sample] of queue) {
      if (signal.aborted) return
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

interface Sources {
  readThreads: typeof readThreads
  available?: typeof folderAvailable
}

export function createOverview(groups: Group[], sources: Sources = { readThreads, available: folderAvailable }, now = Date.now,
  remotes = createRemotes(undefined, now), history = new Map<string, Sample<ThreadList>>()) {
  const { available } = sources
  const machines = remotes.configure(groups)
  const threads = new Map<string, Sample<ThreadList>>()
  for (const project of groups.flatMap(group => group.projects)) {
    if (!project.machine) threads.set(project.path, { ...history.get(project.path), checkingSince: undefined })
  }

  history.clear()
  for (const [path, sample] of threads) history.set(path, sample)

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
    const updating = machine ? sample.checkingSince !== undefined : !!pending && time - lastPoll! < 30_000
    const checked = pending ? undefined : lastPoll
    const disconnected = sample.failed === 'disconnected' || sample.failed === 'approval'
    return {
      id: projectId(project.path, project.machine?.name),
      ...(project.machine && { machine: project.machine.name }),
      name: project.name,
      state: disconnected ? null : sample.value?.state ?? null,
      updatedAt: sample.value?.updatedAt ?? null,
      threads: sample.value?.threads ?? [],
      draft: disconnected || (machine && !sample.value) ? null : draftLink(project, sample, samples),
      t3: sourceStatus(sample, time, updating, machine ? undefined : checked),
    }
  }

  const local = new AbortController()
  let pending: Promise<void> | undefined
  let lastPoll: number | undefined
  function refreshLocal() {
    if (!pending && (lastPoll === undefined || now() - lastPoll >= 14_000)) {
      lastPoll = now()
      const check = available && checkMounted(available)
      const localRead = check ? async (path: string) => {
        if (!await check(path)) throw new SourceError('disconnected')
        return sources.readThreads(path)
      } : sources.readThreads
      pending = update(interleave(threads), localRead, now, local.signal).then(() => {
        lastPoll = now()
        pending = undefined
      })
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
    const cold = lastPoll === undefined
    const running = refreshLocal()
    remotes.refresh()
    // Wait briefly for data on the first request, answer at once afterwards.
    if (cold && running) await Promise.race([running, delay(500, undefined, { ref: false })])
    return snapshot()
  }

  /** Only a visible local folder may reach an app command on this computer. */
  function locate(id: string) {
    return groups.flatMap(group => group.projects).find(item => !item.machine && projectId(item.path) === id)?.path ?? null
  }
  // Recheck local folders on click, including the interval between two polls.
  async function connected(id: string) {
    const path = locate(id)
    if (!path) return false
    const sample = threads.get(path)!
    if (!available) return sample.failed !== 'disconnected'
    const online = await available(path)
    if (!online) sample.failed = 'disconnected'
    else if (sample.failed === 'disconnected') sample.failed = undefined
    return online
  }

  function stop({ keepRemotes = false } = {}) {
    local.abort()
    if (!keepRemotes) remotes.stop()
  }

  return { get, refresh, refreshLocal, snapshot, locate, connected, stop }
}
