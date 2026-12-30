import type { Group, Machine } from './config.ts'
import type { Sample } from './overview.ts'
import { SourceError, type Problem } from './run.ts'
import { readMachine, type Batch } from './ssh.ts'
import type { ThreadList } from './threads.ts'

interface Remote {
  machine: Machine
  samples: Map<string, Sample<ThreadList>>
  failures: number
  due: number
  pending?: AbortController
}

/** One bounded queue across all requests and configuration reloads. No polling without a reader. */
export function createRemotes(read = readMachine, now = Date.now) {
  let machines = new Map<string, Remote>()
  const queue: Remote[] = []
  let active = 0
  let idle: Promise<void> | undefined
  let done: (() => void) | undefined

  function configure(groups: Group[]) {
    const next = new Map<string, Remote>()
    for (const { machine, path } of groups.flatMap(group => group.projects)) {
      if (!machine) continue
      let remote = next.get(machine.name)
      if (!remote) {
        remote = { machine: { ...machine }, samples: new Map(), failures: 0, due: 0 }
        next.set(machine.name, remote)
      }
      remote.samples.set(path, {})
    }
    for (const [name, previous] of machines) {
      const current = next.get(name)
      if (current && previous.machine.host === current.machine.host && previous.machine.environment === current.machine.environment) {
        const paths = [...current.samples.keys()]
        // Renames and moves only change labels. Keep the running batch and its retry schedule.
        if (previous.samples.size === paths.length && paths.every(path => previous.samples.has(path))) {
          next.set(name, previous)
          continue
        }
        for (const path of paths) {
          const old = previous.samples.get(path)
          if (old) current.samples.set(path, { ...old, checkingSince: undefined })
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
      results = await read(remote.machine.host, [...remote.samples.keys()], signal)
    } catch (error) {
      if (error instanceof SourceError && error.problem === 'missing') failure = 'missing'
    }
    if (signal.aborted) return
    const time = now()
    let online = false
    for (const [path, sample] of remote.samples) {
      const result = results?.get(path) ?? failure
      sample.checkingSince = undefined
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
    while (active < 4 && queue.length) {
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
    for (const remote of machines.values()) {
      if (remote.pending || now() < remote.due) continue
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
