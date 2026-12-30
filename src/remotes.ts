import type { Group, Machine } from './config.ts'
import type { Sample } from './overview.ts'
import { batchTimeout, SourceError, type Problem } from './run.ts'
import { readMachine, type Batch } from './ssh.ts'
import type { T3Session } from './t3.ts'
import type { ThreadList } from './threads.ts'

const slots = 4

export const remoteWait = (machines: number) => Math.ceil(machines / slots) * batchTimeout + 1_000

interface Remote {
  machine: Machine
  ids: Map<string, string>
  samples: Map<string, Sample<ThreadList>>
  failures: number
  due: number
  pending?: AbortController
}

/** One bounded queue across all requests and configuration reloads. No polling without a reader. */
export function createRemotes(read = readMachine, now = Date.now, session?: T3Session) {
  let machines = new Map<string, Remote>()
  const queue: Remote[] = []
  let active = 0
  let idle: Promise<void> | undefined
  let done: (() => void) | undefined

  function configure(groups: Group[]) {
    const next = new Map<string, Remote>()
    for (const { machine, path, t3 } of groups.flatMap(group => group.projects)) {
      if (!machine) continue
      let remote = next.get(machine.name)
      if (!remote) {
        remote = { machine: { ...machine }, ids: new Map(), samples: new Map(), failures: 0, due: 0 }
        next.set(machine.name, remote)
      }
      remote.samples.set(path, {})
      remote.ids.set(path, t3 ?? '')
    }
    for (const [name, previous] of machines) {
      const current = next.get(name)
      if (current && previous.machine.host === current.machine.host && previous.machine.environment === current.machine.environment) {
        const paths = [...current.samples.keys()]
        // Renames and moves only change labels. Keep the running batch and its retry schedule.
        if (previous.samples.size === paths.length && paths.every(path => previous.samples.has(path) && previous.ids.get(path) === current.ids.get(path))) {
          next.set(name, previous)
          continue
        }
        for (const path of paths) {
          const old = previous.samples.get(path)
          if (old && previous.ids.get(path) === current.ids.get(path)) current.samples.set(path, { ...old, checkingSince: undefined })
        }
      }
      previous.pending?.abort()
    }
    machines = next
    return next
  }

  async function poll(remote: Remote, signal: AbortSignal) {
    for (const sample of remote.samples.values()) sample.checkingSince = now()
    let results: Batch | undefined
    let failure: Problem = 'disconnected'
    try {
      if (remote.machine.via === 't3') {
        if (!session?.current) throw new SourceError('approval')
        results = await session.current.read(remote.machine, remote.ids, signal)
      } else results = await read(remote.machine.host, [...remote.ids.keys()], signal)
    } catch (error) {
      if (error instanceof SourceError && error.problem !== 'unreachable') failure = error.problem
    }
    if (signal.aborted) return
    // A deadline on one drive must not starve the rest of the machine.
    if (results && results.size < remote.samples.size) {
      // Two linked reads or one SSH read can be in flight at the deadline.
      const batch = results
      const waiting = [...remote.ids.keys()].filter(path => !batch.has(path)).slice(0, remote.machine.via === 't3' ? 2 : 1)
      if (!batch.size) for (const path of waiting) batch.set(path, 'unreachable')
      const rotate = [...batch.keys()]
      // Retry a known stall behind healthy reads. A new interruption still gets first turn.
      if ([...batch.values()].some(item => typeof item !== 'string')) {
        rotate.push(...waiting.filter(path => remote.samples.get(path)?.failed === 'unreachable'))
      }
      for (const path of rotate) {
        const id = remote.ids.get(path)!
        remote.ids.delete(path)
        remote.ids.set(path, id)
      }
      // A linked transport outage affects every project. An absent SSH folder does not.
      if (remote.machine.via === 't3' && results.size && [...results.values()].every(item => item === 'disconnected')) {
        results = undefined
      }
    }
    const time = now()
    let online = false
    for (const [path, sample] of remote.samples) {
      sample.checkingSince = undefined
      const result = results ? results.get(path) : failure
      if (result === undefined) continue
      if (typeof result === 'string') {
        sample.failed = result
      } else {
        online = true
        sample.value = result
        sample.asOf = time
        sample.failed = undefined
      }
    }
    remote.failures = online ? 0 : remote.failures + 1
    remote.due = time + (online ? 14_000 : Math.min(300_000, 30_000 * 2 ** (remote.failures - 1)))
  }

  function pump() {
    while (active < slots && queue.length) {
      const remote = queue.shift()!
      const signal = remote.pending!.signal
      if (signal.aborted) continue
      active++
      void poll(remote, signal).finally(() => {
        active--
        remote.pending = undefined
        pump()
      })
    }
    if (!active && !queue.length) {
      done?.()
      idle = done = undefined
    }
  }

  function refresh() {
    for (const remote of [...machines.values()].sort((a, b) => a.failures - b.failures)) {
      const approved = session?.current && remote.machine.via === 't3'
        && remote.samples.values().next().value?.failed === 'approval'
      if (remote.pending || (!approved && now() < remote.due)) continue
      remote.pending = new AbortController()
      queue.push(remote)
      idle ??= new Promise<void>(resolve => { done = resolve })
    }
    pump()
    return idle
  }

  function stop() {
    for (const remote of machines.values()) remote.pending?.abort()
    machines = new Map()
  }

  return { configure, refresh, stop, get refreshing() { return !!idle } }
}
