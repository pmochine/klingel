import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import test, { type TestContext } from 'node:test'
import { readSettings } from '../src/config.ts'
import { configPath } from '../src/meta.ts'
import type { Names } from '../src/names.ts'
import { cli, home, settled, start } from './helpers.ts'

const remote = 'desk.test.ts.net:8453'
const login = 'reader@example.org'

async function listing(origin: string): Promise<Names> {
  const response = await fetch(origin + '/api/names')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('access-control-allow-origin'), null)
  return response.json()
}

async function setup(t: TestContext) {
  const { env, folder } = home(t)
  const file = join(folder, relative(homedir(), configPath))
  mkdirSync(dirname(file), { recursive: true })
  for (const dir of ['work/nib', 'work/ink', 'art/paint']) {
    mkdirSync(join(folder, 'code', dir, '.git'), { recursive: true })
  }
  const raw = JSON.stringify({
    hosts: [remote], allowedLogins: [login], custom: 'keep',
    groups: [
      { name: 'work', projects: [
        { name: 'Blue', path: '~/code/work/nib', t3: 'existing', workspace: 'private', order: 2 },
        { name: 'Hidden ink', path: '~/code/work/ink', hidden: true },
      ] },
      { name: 'art', projects: [{ name: 'Blue', path: '~/code/art/paint' }] },
    ],
  })
  writeFileSync(file, raw)
  const { origin, output } = await start(t, env)
  const initial = await listing(origin)
  const host = new URL(origin).host
  const headers = { Host: host, Origin: origin, 'Content-Type': 'application/json', 'X-Edit-Token': initial.token }
  const sample = { id: initial.groups[0]!.projects[0]!.id, revision: initial.revision, name: 'Indigo' }

  // Explicit field pairs also let the tests send repeated or missing headers.
  function query(body: string | Buffer = JSON.stringify(sample), patch: Record<string, string | string[] | null | undefined> = {},
    method = 'POST', path = '/api/names', chunked = false) {
    const fields = Object.entries({ ...headers, ...patch }).flatMap(([key, value]) =>
      value === null || value === undefined ? [] : [value].flat().flatMap(item => [key, item]))
    fields.push('Connection', 'close')
    if (chunked) fields.push('Transfer-Encoding', 'chunked')
    else fields.push('Content-Length', String(Buffer.byteLength(body)))
    return new Promise<{ code: number, text: string }>((resolve, reject) => {
      const req = request(origin + path, { method, headers: fields, setHost: false, timeout: 5000 }, response => {
        let text = ''
        response.setEncoding('utf8')
        response.on('data', chunk => { text += chunk })
        response.on('end', () => resolve({ code: response.statusCode!, text }))
      })
      req.on('error', reject).on('timeout', () => req.destroy(new Error('Timed out')))
      if (chunked) req.write(Buffer.from(body).subarray(0, 100))
      req.end(chunked ? Buffer.from(body).subarray(100) : body)
    })
  }
  return { env, folder, file, raw, origin, output, initial, host, sample, query }
}

test('Name edits require the exact local host, origin, JSON type, method and the current server token', async t => {
  const { env, file, raw, origin, initial, query, host } = await setup(t)
  const another = await start(t, env)
  const other = await listing(another.origin)
  assert.notEqual(other.token, initial.token)
  for (const method of ['PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
    assert.equal((await query('', {}, method)).code, 405, method)
  }
  assert.equal((await query('', {}, 'GET')).code, 200)
  assert.equal((await query(undefined, {}, 'POST', '/api/names?name=Other')).code, 405)
  for (const patch of [
    { Host: null }, { Host: [host, host] }, { Host: '127.0.0.1' }, { Host: 'localhost:123' },
    { Host: 'other.example', Origin: 'http://other.example' },
    { Origin: null }, { Origin: [origin, origin] }, { Origin: 'null' }, { Origin: origin + '/' },
    { Origin: 'https://' + host }, { Origin: origin.replace('127.0.0.1', 'localhost') },
    { Origin: 'http://other.example' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' },
    { 'X-Edit-Token': null }, { 'X-Edit-Token': 'wrong' }, { 'X-Edit-Token': other.token },
    { 'X-Edit-Token': [initial.token, initial.token] },
  ]) assert.equal((await query(undefined, patch)).code, 403)
  for (const value of [null, 'text/plain', 'application/x-www-form-urlencoded', ['application/json', 'application/json']]) {
    assert.equal((await query(undefined, { 'Content-Type': value })).code, 415)
  }
  assert.equal((await query(undefined, { 'Content-Encoding': 'gzip' })).code, 415)
  assert.equal(readFileSync(file, 'utf8'), raw)
})

test('Proxy readers see only the visible list. Even an allowed login cannot fetch hidden names or edit', async t => {
  const { query, file, raw, initial } = await setup(t)
  const proxy = { Host: remote, Origin: 'https://' + remote, 'Tailscale-User-Login': login }
  const visible = await query('', proxy, 'GET', '/api/projects')
  assert.equal(visible.code, 200)
  assert.equal(JSON.parse(visible.text).canEdit, false)
  assert.equal(JSON.parse(visible.text).linksOnly, true)
  assert.equal((await query('', { ...proxy, 'Tailscale-User-Login': login.toUpperCase() }, 'GET', '/api/projects')).code, 403)
  assert.equal(JSON.parse(visible.text).editRevision, undefined)
  assert.ok(!visible.text.includes(initial.token))
  assert.doesNotMatch(visible.text, /Hidden ink|private|code\/work/)
  for (const patch of [proxy, { ...proxy, Origin: 'http://' + remote }, { ...proxy, 'Tailscale-User-Login': 'unknown' },
    { Forwarded: 'for=192.0.2.1' }, { 'X-Forwarded-Host': remote }, { 'Tailscale-User-Login': login },
    { 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://other.example' }]) {
    assert.equal((await query('', patch, 'GET')).code, 403)
    assert.equal((await query(undefined, patch)).code, 403)
  }
  assert.equal(readFileSync(file, 'utf8'), raw)
})

test('Only known IDs, short display names and visibility are accepted. Paths and extra settings are refused', async t => {
  const { query, file, raw, sample, initial, output } = await setup(t)
  const group = initial.groups[0]!
  assert.doesNotMatch(JSON.stringify(initial), /~\/|private|existing|path|reader@|order/)
  assert.equal(group.projects[1]?.hidden, true)
  assert.equal(group.projects[1]?.viewId, undefined)
  assert.notEqual(group.projects[0]?.viewId, initial.groups[1]!.projects[0]?.viewId)
  for (const body of ['', 'null', '[1]', '{', Buffer.from([0xff]), JSON.stringify({ id: sample.id, revision: sample.revision }),
    ...[
      { id: 'unknown' }, { id: null }, { id: '~/code/work/nib' }, { id: 'g99' },
      { groupId: 'missing' }, { groupId: sample.id }, { groupId: group.id, id: group.id },
      { name: 7 }, { name: 'a'.repeat(121) }, { name: 'line\nbreak' }, { name: 'left\u202eright' },
      { name: '\ud800' }, { name: '/sample/folder' }, { name: '~/private' }, { name: '..' },
      { name: '..\\new' }, { hidden: 'yes' }, { path: '/sample/other' }, { session: 'other' },
      { t3: 'other' }, { hosts: [] }, { allowedLogins: [] }, { token: initial.token },
    ].map(fields => JSON.stringify({ ...sample, ...fields })),
  ]) assert.equal((await query(body)).code, 400)
  const large = JSON.stringify(sample).padEnd(1025)
  for (const chunked of [true, false]) assert.equal((await query(large, {}, 'POST', '/api/names', chunked)).code, 413)
  assert.equal((await query(JSON.stringify({ ...sample, id: group.id, name: 'ART' }))).code, 422)
  assert.equal(readFileSync(file, 'utf8'), raw)
  assert.doesNotMatch(output(), /Indigo|Hidden ink|private|existing/)
  assert.ok(!output().includes(initial.token))
})

test('A 1,024 byte JSON edit with a split UTF-8 character reaches the matching localhost origin', async t => {
  const { query, host, sample, file } = await setup(t)
  const local = host.replace('127.0.0.1', 'localhost')
  const name = '雨'.repeat(120)
  const text = JSON.stringify({ ...sample, name })
  const start = ' '.repeat(99 - text.indexOf('雨')) + text
  const body = start + ' '.repeat(1024 - Buffer.byteLength(start))
  const result = await query(body, { Host: local.toUpperCase(), Origin: 'http://' + local }, 'POST', '/api/names', true)
  assert.equal(result.code, 200)
  assert.equal(readSettings(file).settings.groups[0]!.projects[0]!.name, name)
})

test('One edit can rename, move and hide. Duplicate names, reset, show, reload and later init keep the right entries', async t => {
  const { query, origin, initial, file, env, folder } = await setup(t)
  let current = initial
  async function save(id: string, changes: object) {
    const response = await query(JSON.stringify({ revision: current.revision, id, ...changes }))
    assert.equal(response.code, 200, response.text)
    const result: Names & { savedId: string } = JSON.parse(response.text)
    assert.notEqual(result.revision, current.revision)
    assert.equal(result.token, initial.token)
    current = result
    return result.savedId
  }
  const group = initial.groups[0]!
  const project = group.projects[0]!
  const destination = initial.groups[1]!
  const moved = await save(project.id, { name: '  藍  ', groupId: destination.id, hidden: true })
  assert.equal((await query()).code, 409)
  assert.deepEqual(readSettings(file).settings.groups[1]?.projects[1], {
    name: '藍', path: '~/code/work/nib', t3: 'existing', workspace: 'private', order: 2, hidden: true,
  })
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const hidden = await settled(origin)
  assert.doesNotMatch(hidden.text, /藍|Hidden ink/)
  assert.equal(hidden.data.canEdit, true)
  assert.equal(hidden.data.editRevision, current.revision)
  await save(moved, { name: '   ', hidden: false })
  const restored = (await settled(origin)).data.groups[1].projects[0]
  assert.equal(restored.name, 'nib')
  assert.equal(current.groups[1]!.projects[0]!.viewId, restored.id)
  assert.equal(current.groups[1]!.projects[0]!.id, moved)
  await save(group.id, { name: 'Atelier', hidden: true })
  assert.equal((await settled(origin)).data.groups.length, 1)
  await save(group.id, { name: '', hidden: false })
  assert.equal(current.groups[0]?.name, 'work')
  await save(group.id, { name: 'Atelier' })
  await save(moved, { name: 'New ink' })
  mkdirSync(join(folder, 'code/work/new/.git'), { recursive: true })
  assert.equal((await cli(env, ['init', 'code', '--yes'])).code, 0)
  const saved = readSettings(file)
  assert.equal(saved.settings.groups[0]?.name, 'Atelier')
  assert.deepEqual(saved.settings.groups[0]?.projects.map(item => item.name), ['Hidden ink', 'new'])
  assert.deepEqual(saved.settings.groups[1]?.projects.map(item => item.name), ['Blue', 'New ink'])
  assert.equal(JSON.parse(saved.raw!).custom, 'keep')
  assert.equal(existsSync(join(folder, 'code/work/nib/.git')), true)
  assert.equal((await query(JSON.stringify({ revision: current.revision, id: moved, name: 'Old' }))).code, 409)
  assert.equal(readFileSync(file, 'utf8'), saved.raw)
})

test('Simultaneous edits of one revision save one change and return conflicts to the other tabs', async t => {
  const { query, initial, file } = await setup(t)
  const edits = Array.from({ length: 12 }, (_, i) => ({
    revision: initial.revision, id: initial.groups[i % 2]!.projects[0]!.id, name: 'Shade ' + i,
  }))
  const replies = await Promise.all(edits.map(edit => query(JSON.stringify(edit))))
  const winner = replies.findIndex(reply => reply.code === 200)
  assert.ok(winner >= 0)
  assert.equal(replies.filter(reply => reply.code === 409).length, edits.length - 1)
  const saved = readSettings(file).settings.groups
  assert.equal(saved[winner % 2]!.projects[0]!.name, edits[winner]!.name)
  assert.equal(saved[1 - winner % 2]!.projects[0]!.name, 'Blue')
})

test('Invalid and linked configuration files are never replaced. Errors contain no settings', async t => {
  const { query, file, raw, origin, output } = await setup(t)
  writeFileSync(file, '{bad')
  assert.equal((await query()).code, 403)
  assert.equal((await query('', {}, 'GET')).code, 403)
  assert.equal(readFileSync(file, 'utf8'), '{bad')
  const target = file + '.original'
  renameSync(file, target)
  writeFileSync(target, raw)
  symlinkSync(target, file)
  const { revision, groups } = await listing(origin)
  const result = await query(JSON.stringify({ revision, id: groups[0]!.id, name: 'Name' }))
  assert.equal(result.code, 500)
  assert.doesNotMatch(result.text + output(), /Hidden ink|original|private|code\/work/)
  assert.equal(readFileSync(target, 'utf8'), raw)
})
