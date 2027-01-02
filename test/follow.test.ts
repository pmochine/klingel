import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { parseSettings, type Settings } from '../src/config.ts'
import { followed, listProjects, unseenChats } from '../src/follow.ts'
import { watched } from '../src/live.ts'
import { home } from './helpers.ts'

const online = async () => true
const same = async () => new Map<string, string>()
const item = (path: string, title = 'x') => ({ id: 'id:' + path.split('/').at(-1), title, path })
const settings = (): Settings => ({ groups: [
  { name: 'Shop', projects: [{ name: 'Web', path: '/sample/shop/web' }] },
  { name: 'Garden', projects: [{ name: 'Herbs', path: '/sample/garden/herbs', hidden: true }] },
] })

test('New projects join the group in their title or beside their siblings', async () => {
  const before = settings()
  const draft = await followed(before, [item('/sample/shop/web'), item('/sample/garden/herbs'), item('/other/books', 'shop · Books'),
    item('/sample/Garden/roses'), item('/sample/Garden/tulips', 'Nowhere · Tulips')], online, same)
  assert.deepEqual(before, settings())
  assert.deepEqual(draft?.groups.map(group => [group.name, group.projects.map(project => project.name)]),
    [['Shop', ['Web', 'books']], ['Garden', ['Herbs']], ['sample Garden', ['roses', 'tulips']]])
  assert.equal(draft?.groups[0]!.projects[1]!.t3, 'id:books')
  assert.equal(draft?.groups[2]!.projects[0]!.t3, 'id:roses')
})

test('Known, hidden, linked and disconnected folders add nothing', async () => {
  assert.equal(await followed(settings(), [item('/sample/garden/herbs')], online, same), null)
  assert.equal(await followed(settings(), [item('/new/one')], async () => false, same), null)
  assert.equal(await followed(settings(), [item('/link/web')], online, async () => new Map([['/link/web', '/sample/shop/web']])), null)
})

test('Read only live projects with valid fields and fail on an unknown format', async t => {
  const { folder } = home(t)
  const file = join(folder, 'state.sqlite')
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(file)
  database.exec('CREATE TABLE projection_projects (project_id, title, workspace_root, created_at, deleted_at, archived_at)')
  const add = database.prepare('INSERT INTO projection_projects VALUES (?, ?, ?, 1, ?, ?)')
  add.run('one', 'One', '/sample/one/', null, null)
  add.run('two', 'Two', '/sample/two', 'yes', null)
  add.run('three', 'Three', '/sample/three', null, 'yes')
  add.run('bad id', 'Bad', '/sample/bad', null, null)
  add.run('up', 'Up', '/sample/../up', null, null)
  add.run('relative', 'Relative', 'sample', null, null)
  assert.deepEqual(await listProjects(file), [{ id: 'one', title: 'One', path: '/sample/one' }])
  database.exec('DROP TABLE projection_projects')
  database.close()
  await assert.rejects(listProjects(file))
  await assert.rejects(listProjects(join(folder, 'missing')))
})

test('A chat is unseen only when its last run completed after the last visit', async t => {
  const { folder } = home(t)
  const file = join(folder, 'state.sqlite')
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(file)
  database.exec(`CREATE TABLE orchestration_v2_projection_threads (thread_id, payload_json, deleted_at, archived_at);
    CREATE TABLE orchestration_v2_projection_runs (thread_id, ordinal, status, payload_json)`)
  const chat = (id: string, visit: string | null, runs: [status: string, end: string | null][], gone: string | null = null) => {
    database.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, NULL)')
      .run(id, JSON.stringify({ lastVisitedAt: visit && `2026-03-03T${visit}:00.000Z` }), gone)
    runs.forEach(([status, end], index) => database.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)')
      .run(id, index, status, JSON.stringify({ completedAt: end && `2026-03-03T${end}:00.000Z` })))
  }
  chat('news', '10:00', [['completed', '09:00'], ['completed', '11:00']])
  chat('read', '12:00', [['completed', '11:00']])
  chat('never visited', null, [['completed', '11:00']])
  chat('stopped', '10:00', [['completed', '11:00'], ['interrupted', '11:30']])
  chat('busy', '10:00', [['completed', '11:00'], ['running', null]])
  chat('empty', '10:00', [])
  chat('deleted', '10:00', [['completed', '11:00']], 'yes')
  assert.deepEqual([...await unseenChats(file)], ['news'])
  database.exec('DROP TABLE orchestration_v2_projection_runs')
  database.close()
  await assert.rejects(unseenChats(file))
})

test('The page adds a new project once, keeps the rest and logs a failure once', async t => {
  const { folder } = home(t)
  const file = join(folder, 'config.json')
  const write = (value: object) => writeFileSync(file, JSON.stringify(value))
  const read = () => parseSettings(readFileSync(file, 'utf8'))
  let now = 0
  let looks = 0
  let broken = false
  const events: string[] = []
  const list = async () => {
    looks++
    if (broken) throw new Error('format')
    return [item(folder, 'Shop · New')]
  }
  write(settings())
  const live = watched(file, event => events.push(event), undefined, list, () => now)
  await live.current()
  assert.equal(looks, 0, 'off by default')
  write({ ...settings(), t3Projects: true })
  await live.current()
  for (let i = 0; i < 100 && read().groups[0]!.projects.length === 1; i++) await delay(50)
  assert.equal(read().groups[0]!.projects.length, 2)
  assert.equal(read().t3Projects, true)
  assert.equal((await live.current()).settings.groups[0]!.projects.length, 2)
  assert.equal(looks, 1)
  broken = true
  for (let i = 0; i < 2; i++) {
    now += 31_000
    await live.current()
    await delay(20)
  }
  assert.equal(looks, 3)
  assert.deepEqual(events, ['projects'])
  assert.equal(read().groups[0]!.projects.length, 2)
  live().overview.stop()
})
