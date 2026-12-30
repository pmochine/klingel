import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { catalog, readSettings } from '../src/config.ts'
import { createOverview, type Sample } from '../src/overview.ts'
import { parseThreads, type ThreadList } from '../src/threads.ts'
import { cli, home, settled, start } from './helpers.ts'
import { fakeMachines } from './ssh-fake.ts'

const thread = {
  threadId: 'color', title: 'Choose a shade', status: 'idle', settled: false, snoozed: false,
  waitingForInput: true, link: 'https://app.t3.codes/threads/catalog/color', projectId: 'art',
}

test('A disk disappears between polls. Neither the page nor CLI can open, even with cached chats', async t => {
  const { env, folder, stub, configure } = fakeMachines(t)
  const disk = join(folder, 'Disk')
  const shop = join(disk, 'shop')
  const app = join(folder, 'opened')
  mkdirSync(shop, { recursive: true })
  stub('t3', `
    if (process.argv[2] !== 'thread' || !require('node:fs').existsSync(process.argv[5])) {
      require('node:fs').writeFileSync(${JSON.stringify(app)}, 'unexpected')
      process.exit(1)
    }
    console.log(JSON.stringify([${JSON.stringify(thread)}]))
  `)
  const settings = { groups: [{ name: 'Work', projects: [{ name: 'Discounts', path: shop }] }] }
  configure(settings)
  const { origin } = await start(t, env)
  configure({ ...settings, port: Number(new URL(origin).port) })
  const before = (await settled(origin)).data.groups[0].projects[0]
  assert.equal(before.state, 'needs_input')
  const check = async () => (await (await fetch(origin + '/api/connected/' + before.id)).json()).connected
  assert.equal(await check(), true)
  renameSync(disk, disk + ' unplugged')
  const post = () => fetch(origin + '/api/open', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: before.id, target: 't3' }),
  })
  assert.equal(await check(), false)
  assert.ok([403, 409].includes((await post()).status))
  const offline = (await settled(origin)).data.groups[0].projects[0]
  assert.equal(offline.state, null)
  assert.equal(offline.t3.problem, 'disconnected')
  assert.equal(offline.t3.status, 'stale')
  assert.equal(offline.draft, null)
  assert.deepEqual(offline.threads, before.threads)
  assert.match((await cli(env, ['list'])).stdout, /not connected/)
  for (const flags of [[], ['--herdr']]) {
    const result = await cli(env, ['open', 'Discounts', ...flags])
    assert.equal(result.code, 1)
    assert.match(result.stderr, /Reconnect the drive/)
  }
  assert.equal((await cli(env, ['rename', 'Discounts', 'Offers'])).code, 0)
  const renamed = (await settled(origin)).data.groups[0].projects[0]
  assert.equal(renamed.name, 'Offers')
  assert.deepEqual(renamed.threads, before.threads)
  assert.equal(existsSync(app), false)
  renameSync(disk + ' unplugged', disk)
  assert.equal(await check(), true)
  const restored = (await settled(origin)).data.groups[0].projects[0]
  assert.equal(restored.state, 'needs_input')
  assert.equal(restored.t3.asOf, before.t3.asOf)
  assert.equal(restored.draft, before.draft)
  assert.equal(existsSync(app), false)
})

test('A slow drive leaves other drives responsive. A reconnected drive recovers without restart', async t => {
  const { folder } = home(t)
  const projects = ['One/a', 'One/b', 'One/c', 'Two/d', 'Three/e'].map(name => ({ name, path: join(folder, name) }))
  const history = new Map<string, Sample<ThreadList>>()
  let now = 15_000
  let wait = false
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const reads: string[] = []
  const overview = createOverview(catalog({ groups: [{ name: 'Art', projects }] }), {
    async readThreads(path) { reads.push(path); return parseThreads([thread]) },
    async readSession() { return [] },
    async available(path) {
      if (wait && path.includes('/One/')) { await gate; return false }
      return true
    },
  }, () => now, undefined, history)
  await overview.refresh()
  now += 15_000
  wait = true
  const updating = overview.refresh()
  await new Promise(resolve => setImmediate(resolve))
  const during = await overview.get()
  assert.equal(during.refreshing, true)
  assert.equal(during.groups[0]!.projects.at(-1)!.t3.asOf, new Date(now).toISOString())
  release()
  await updating
  assert.equal(reads.length, 7)
  const first = () => overview.snapshot().groups[0]!.projects[0]!
  assert.equal(first().t3.problem, 'disconnected')
  assert.equal(first().threads[0]!.title, thread.title)
  now += 15_000
  wait = false
  await overview.refresh()
  assert.equal(first().state, 'needs_input')
  assert.equal(first().t3.status, 'ok')
})

test('A sleeping mount with a hundred entries takes one probe and cannot starve the other drives', async () => {
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const paths = [
    ...Array.from({ length: 100 }, (_, i) => '/Volumes/Gold/project' + i),
    '/Volumes/Green/art', '/examples/shop',
  ]
  const projects = paths.map((path, i) => ({ name: 'Project ' + i, path }))
  const probes: string[] = []
  const reads: string[] = []
  const overview = createOverview(catalog({ groups: [{ name: 'Design', projects }] }), {
    async readThreads(path) { reads.push(path); return parseThreads([thread]) },
    async readSession() { return [] },
    async available(path) {
      probes.push(path)
      if (path.startsWith('/Volumes/Gold')) { await gate; return false }
      return true
    },
  })
  const updating = overview.refresh()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(reads.sort(), ['/Volumes/Green/art', '/examples/shop'])
  assert.equal(overview.snapshot().groups[0]!.projects.at(-2)!.state, 'needs_input')
  release()
  await updating
  assert.deepEqual(probes.filter(path => path.startsWith('/Volumes/Gold')), ['/Volumes/Gold'])
  assert.equal(overview.snapshot().groups[0]!.projects.filter(row => row.t3.problem === 'disconnected').length, 100)
})

test('Changing the mount path keeps edits, hidden entries, group and project IDs from T3', async t => {
  const { folder, env, configure, file } = fakeMachines(t)
  const old = join(folder, 'Disk')
  const next = old + ' 1'
  for (const name of ['shop', 'posters']) mkdirSync(join(next, name, '.git'), { recursive: true })
  const remote = { name: 'Shop', machine: 'Desk', path: join(old, 'shop') }
  configure({ machines: [{ name: 'Desk', host: 'winter' }], groups: [{ name: 'Sales', projects: [
    { name: 'Offers', path: join(old, 'shop'), t3: 'id:7' },
    { name: 'Signs', path: join(old, 'posters'), hidden: true },
    { name: 'Similar', path: old + 'ette/shop' },
    remote,
  ] }] })
  const moved = await cli(env, ['relocate', '--disk', old, next])
  assert.equal(moved.code, 0, moved.stderr)
  assert.match(moved.stdout, /Updated 2 project paths/)
  const after = readSettings(file)
  assert.deepEqual(after.settings.groups, [{ name: 'Sales', projects: [
    { name: 'Offers', path: '~/Disk 1/shop', t3: 'id:7' },
    { name: 'Signs', path: '~/Disk 1/posters', hidden: true },
    { name: 'Similar', path: old + 'ette/shop' },
    remote,
  ] }])
  assert.match((await cli(env, ['init', next, '--yes'])).stdout, /Nothing new/)
  for (const bad of [join(next, 'missing'), join(next, 'posters')]) {
    const result = await cli(env, ['relocate', 'Offers', bad])
    assert.equal(result.code, 1)
    assert.equal(readFileSync(file, 'utf8'), after.raw)
  }
  const single = join(folder, 'another')
  mkdirSync(single)
  assert.equal((await cli(env, ['relocate', 'Offers', single])).code, 0)
  assert.deepEqual(readSettings(file).settings.groups[0]!.projects[0], { name: 'Offers', path: '~/another', t3: 'id:7' })
  assert.ok(existsSync(join(next, 'shop/.git')))
  writeFileSync(join(folder, 'file'), '')
  assert.equal((await cli(env, ['relocate', 'Offers', 'file'])).code, 1)
})
