import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { catalog, type Settings } from '../src/config.ts'
import { createOverview, type ProjectView } from '../src/overview.ts'
import { createRemotes } from '../src/remotes.ts'
import { parseThreads } from '../src/threads.ts'
import { settled, start } from './helpers.ts'
import { fakeMachines } from './ssh-fake.ts'

const path = '/sample/shop'
const thread = (env: string) => ({
  threadId: 'color', title: 'Choose a color', status: 'idle', settled: false, snoozed: false,
  waitingForInput: true, link: 'https://app.t3.codes/threads/' + env + '/color', projectId: 'catalog',
})

function fleet(count: number): Settings {
  const machines = Array.from({ length: count }, (_, n) => ({ name: 'Desk ' + n, host: 'desk-' + n }))
  const pair = (machine?: string) => [{ name: 'Shop', path, machine }, { name: 'Book', path: path + '-book', t3: 'book', machine }]
  return { machines, groups: [{ name: 'Projects', projects: [...pair(), ...machines.flatMap(machine => pair(machine.name))] }] }
}

const local = {
  readThreads: async (folder: string) => parseThreads(folder === path ? [thread('here')] : []),
  readSession: async () => [],
}

test('Twenty machines have four slots, independent local reads and one batch per machine', async () => {
  const groups = catalog(fleet(20))
  const calls: string[] = []
  let active = 0
  let peak = 0
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const remotes = createRemotes(async (host, paths) => {
    calls.push(host)
    peak = Math.max(peak, ++active)
    await gate
    active--
    assert.deepEqual(paths, [path, path + '-book'])
    if (host === 'desk-0') throw new Error('offline')
    return new Map(paths.map(folder => [folder, parseThreads(folder === path ? [thread(host)] : [])]))
  })
  const overview = createOverview(groups, local, Date.now, remotes)
  const [first] = await Promise.all([overview.get(), overview.get(), overview.get()])
  assert.equal(first.refreshing, true)
  assert.equal(first.groups[0]!.projects[0]!.state, 'needs_input')
  assert.equal(first.groups[0]!.projects[2]!.t3.status, 'pending')
  assert.equal(calls.length, 4)
  release()
  await overview.refresh()
  assert.equal(peak, 4)
  assert.equal(calls.length, 20)
  assert.equal(new Set(calls).size, 20)
  const rows = overview.snapshot().groups[0]!.projects
  assert.equal(rows[1]!.draft, 't3code://new/draft?environmentId=here&projectId=book')
  assert.equal(rows[2]!.t3.status, 'unavailable')
  assert.equal(rows[3]!.draft, null)
  for (let i = 1; i < 20; i++) {
    assert.equal(rows[2 * i + 3]!.draft, 't3code://new/draft?environmentId=desk-' + i + '&projectId=book')
  }
})

test('Four stalled first reads back off and give the other sixteen machines the next slots', async () => {
  let now = 0
  const calls: string[] = []
  const remotes = createRemotes(async (host, paths) => {
    calls.push(host + paths[0])
    if (/^desk-[0-3]$/.test(host)) return new Map([[paths[0]!, 'unreachable' as const]])
    return new Map(paths.map(folder => [folder, parseThreads([])]))
  }, () => now)
  remotes.configure(catalog(fleet(20)))
  async function poll(seconds: number, stalled: number) {
    calls.length = 0
    now = seconds * 1000
    await remotes.refresh()
    assert.equal(calls.length, 16 + stalled)
    if (seconds) assert.equal(calls[0], 'desk-4' + path)
  }
  await poll(0, 4)
  await poll(15, 0)
  await poll(30, 4)
  assert.equal(calls[16], 'desk-0' + path + '-book')
  await poll(75, 0)
  await poll(90, 4)
  assert.equal(calls[16], 'desk-0' + path)
})

test('A stalled SSH project gets retried after healthy projects on every subsequent poll', async () => {
  let now = 0
  let stuck = true
  const remotes = createRemotes(async (_, paths) => {
    const index = stuck ? paths.indexOf(path) : paths.length
    if (!index) return new Map([[path, 'unreachable' as const]])
    const result = new Map(paths.slice(0, index).map(folder => [folder, parseThreads([])]))
    return stuck ? Object.assign(result, { timedOut: [path] }) : result
  }, () => now)
  const { samples } = remotes.configure(catalog(fleet(1))).get('Desk 0')!
  await remotes.refresh()
  assert.equal(samples.get(path)!.failed, 'unreachable')
  for (now = 30_000; now <= 75_000; now += 15_000) {
    await remotes.refresh()
    assert.equal(samples.get(path + '-book')!.asOf, now)
  }
  stuck = false
  await remotes.refresh()
  assert.equal(samples.get(path)!.asOf, now)
})

test('Outages keep the last good data across edits, retry less often, then recover independently', async () => {
  const settings = fleet(2)
  let now = 0
  let fail = false
  let count = 0
  const remotes = createRemotes(async (host, paths) => {
    if (host === 'desk-0') {
      count++
      if (fail) throw new Error('private details')
    }
    return new Map(paths.map(folder => [folder, parseThreads([{ ...thread(host), waitingForInput: count === 1 }])]))
  }, () => now)
  const load = () => createOverview(catalog(settings), local, () => now, remotes)
  let overview = load()
  const row = () => overview.snapshot().groups[0]!.projects[2]!
  await overview.refresh()
  const initial = row()
  assert.equal(initial.state, 'needs_input')
  fail = true
  now += 15_000
  await overview.refresh()
  assert.equal(row().t3.status, 'stale')
  assert.equal(row().t3.asOf, initial.t3.asOf)
  assert.deepEqual(row().threads, initial.threads)
  assert.equal(overview.snapshot().groups[0]!.projects[4]!.t3.status, 'ok')
  settings.groups[0]!.projects[2]!.name = 'Store'
  overview = load()
  now += 15_000
  await overview.refresh()
  assert.equal(row().name, 'Store')
  assert.equal(row().state, null)
  assert.equal(row().t3.problem, 'disconnected')
  assert.equal(count, 2)
  now += 15_000
  await overview.refresh()
  assert.equal(count, 3)
  now += 45_000
  await overview.refresh()
  assert.equal(count, 3)
  now += 15_000
  fail = false
  await overview.refresh()
  assert.equal(count, 4)
  assert.equal(row().state, 'quiet')
  assert.equal(row().t3.status, 'ok')
  settings.machines![0]!.host = 'desk-change'
  overview = load()
  assert.equal(row().t3.status, 'pending')
  assert.equal(row().draft, null)
})

test('An explicit environment can supply a draft without borrowing another machine’s links', async () => {
  const settings = fleet(2)
  settings.machines![0]!.environment = 'desk:one'
  const remotes = createRemotes(async (_host, paths) => new Map(paths.map(folder => [folder, parseThreads([])])))
  const overview = createOverview(catalog(settings), local, Date.now, remotes)
  await overview.refresh()
  const rows = overview.snapshot().groups[0]!.projects
  assert.equal(rows[2]!.draft, null)
  assert.equal(rows[3]!.draft, 't3code://new/draft?environmentId=desk%3Aone&projectId=book')
  assert.equal(rows[5]!.draft, null)
})

test('A shared SSH deadline keeps waiting chats and retries the interrupted project first', async t => {
  const { stub, folder, isolate } = fakeMachines(t)
  isolate()
  const script = join(folder, 'batch')
  const good = ['K1', '/examples', '[]', '0:0', ''].join('\0')
  const interrupted = `
    const fs = require('node:fs')
    fs.readFileSync(0)
    process.stdout.write(${JSON.stringify(good)})
    process.stdout.write(Buffer.from([91, 123, 34, 240, 159]))
    setTimeout(() => process.exit(1), 30000)
  `
  let clock = 0
  const settings = {
    machines: [{ name: 'Desk', host: 'winter' }],
    groups: [{ name: 'Drawings', projects: ['Red', 'Green', 'Blue'].map(name =>
      ({ name, machine: 'Desk', path: '/examples/' + name })) }],
  }
  const overview = createOverview(catalog(settings), local, () => clock)
  const rows = () => overview.snapshot().groups[0]!.projects
  const warm = [JSON.stringify([thread('paint')]), '1:0', '[]', '2:0', 'end', ''].join('\0')
  stub('ssh', 'process.stdout.write(' + JSON.stringify(good + warm) + ')')
  await overview.refresh()
  const waiting = rows()[1]!
  assert.equal(waiting.state, 'needs_input')
  stub('ssh', interrupted)
  clock += 30_000
  await overview.refresh()
  assert.deepEqual(rows().map(row => row.t3.status), ['ok', 'stale', 'stale'])
  const retained = rows()[1]!
  assert.equal(retained.t3.problem, null)
  assert.equal(retained.state, 'needs_input')
  assert.equal(retained.t3.asOf, waiting.t3.asOf)
  assert.deepEqual(retained.threads, waiting.threads)
  const complete = good + ['[]', '1:0', '[]', '2:0', 'end', ''].join('\0')
  stub('ssh', `
    const fs = require('node:fs')
    fs.writeFileSync(${JSON.stringify(script)}, fs.readFileSync(0))
    process.stdout.write(${JSON.stringify(complete)})
  `)
  clock += 15_000
  await overview.refresh()
  assert.match(readFileSync(script, 'utf8'), /Green' 0[\s\S]*Blue' 1[\s\S]*Red' 2/)
  assert.ok(rows().every(row => row.t3.status === 'ok'))
})

test('An SSH output limit preserves complete replies and rotates the unfinished projects', async t => {
  const { stub, isolate, calls, remote } = fakeMachines(t)
  isolate()
  let now = 0
  const projects = Array.from({ length: 6 }, (_, index) => {
    const name = 'Art ' + index
    mkdirSync(join(remote, name))
    return { name, path: '~/' + name, machine: 'Desk' }
  })
  stub('t3', "console.log(' '.repeat(1500000) + '[]')")
  const overview = createOverview(catalog({
    machines: [{ name: 'Desk', host: 'winter' }], groups: [{ name: 'Art', projects }],
  }), local, () => now)
  const rows = () => overview.snapshot().groups[0]!.projects
  await overview.refresh()
  assert.deepEqual(rows().map(item => item.t3.status), ['ok', 'ok', 'ok', 'ok', 'ok', 'pending'])
  now += 15_000
  await overview.refresh()
  assert.ok(rows().every(item => item.t3.status === 'ok'))
  assert.equal(calls().length, 2)

  // A past error must not strand a recovered project beyond the byte limit.
  stub('t3', "console.log('broken')")
  now += 15_000
  await overview.refresh()
  assert.ok(rows().every(row => row.t3.problem === 'unreachable'))
  stub('t3', "console.log(' '.repeat(1500000) + '[]')")
  for (const wait of [30_000, 15_000]) {
    now += wait
    await overview.refresh()
  }
  assert.ok(rows().every(row => row.t3.status === 'ok'))
})

test('A real server with twenty fake SSH destinations never waits on the slowest for local data', async t => {
  const { stub, configure, env, calls, remote, folder } = fakeMachines(t)
  const settings = fleet(20)
  for (const project of settings.groups[0]!.projects) {
    project.path = join(project.machine ? remote : folder, project.path)
    mkdirSync(project.path, { recursive: true })
  }
  for (const [i, host] of ['slow', 'offline', 'broken'].entries()) settings.machines![i]!.host = host
  configure(settings)
  stub('t3', `
    if (process.argv[2] !== 'thread') process.exit(1)
    const thread = ${JSON.stringify(thread('here'))}
    thread.link = thread.link.replace('here', process.env.REMOTE || 'here')
    console.log(JSON.stringify(process.argv[5].endsWith('book') ? [] : [thread]))
  `)
  const { origin, output } = await start(t, env)
  const before = Date.now()
  const first = await (await fetch(origin + '/api/projects')).json()
  assert.ok(Date.now() - before < 3000)
  assert.equal(first.refreshing, true)
  let localRow = first.groups[0].projects[0]
  while (!localRow.state && Date.now() - before < 3000) {
    await new Promise(resolve => setTimeout(resolve, 50))
    localRow = (await (await fetch(origin + '/api/projects')).json()).groups[0].projects[0]
  }
  assert.equal(localRow.state, 'needs_input')
  assert.equal(first.groups[0].projects[2].t3.status, 'pending')
  const id = first.groups[0].projects[2].id
  const attempt = await fetch(origin + '/api/open', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, target: 't3' }),
  })
  assert.equal(attempt.status, 400)
  const { data, text } = await settled(origin, 180)
  assert.ok(Date.now() - before < 19_000)
  const rows = data.groups[0].projects
  assert.equal(calls().length, 20)
  assert.equal(new Set(calls().map(args => args.at(-2))).size, 20)
  assert.equal(rows.filter((item: ProjectView) => item.t3.status === 'unavailable').length, 6)
  assert.equal(rows[41].draft, 't3code://new/draft?environmentId=desk-19&projectId=book')
  assert.doesNotMatch(text + output(), /private error|private output|\/sample\/shop|"host":/)
})
