import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseSettings, readSettings } from '../src/config.ts'
import { cli, settled } from './helpers.ts'
import { peer } from './peer.ts'

test('Import known T3 folders on different drives and combine Git results. Authorize only for the import', async t => {
  const { run, folder, requests, projects, file, settings } = await peer(t)
  mkdirSync(join(folder, 'Code', 'Books', 'Stories', '.git'), { recursive: true })
  mkdirSync(join(projects[0]!.workspaceRoot, '.git'), { recursive: true })
  const result = await run(['init', '--t3', 'Code', 'Disk One', 'Other disk', '--yes'])
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stderr, /needs read-only access[\s\S]*30 days[\s\S]*Read only/)
  assert.match(result.stdout, /3 new projects/)
  assert.deepEqual(requests.map(item => item.name), ['t3_project_list', 't3_project_list'])
  assert.equal(settings.closed, 1)
  assert.equal(settings.revoked, 1)
  const { settings: saved, raw } = readSettings(file)
  assert.equal(saved.machines, undefined)
  assert.doesNotMatch(raw!, /invented|code_verifier|oauth|secret/)
  const entries = saved.groups.flatMap(group => group.projects)
  assert.equal(entries.length, 3)
  assert.deepEqual(entries.find(row => row.name === 'Posters'), { name: 'Posters', path: '~/Disk One/Shop/Posters', t3: 'art:1' })
  assert.equal(entries.find(row => row.name === 'Party')!.path, '~/Disk Two/Events/Party')
  assert.match((await run(['init', '--t3', '--yes'])).stdout, /Nothing new/)
  assert.equal(readFileSync(file, 'utf8'), raw)
  assert.equal(settings.revoked, 2)
})

test('All projects on a linked computer in one command, with the right draft and chat and no SSH', async t => {
  const { run, file, requests, calls, settings, configure, env, port } = await peer(t)
  const server = await run(['init', '--linked', '--t3-port', String(port), '--yes', '--start', '--port', '0'], true)
  const { data, text } = await settled(server.url)
  assert.equal(data.groups.length, 1)
  const [shop, empty] = data.groups[0].projects
  assert.equal(shop.state, 'needs_input')
  assert.equal(shop.machine, 'Shop computer')
  assert.equal(shop.threads.length, 1)
  assert.equal(shop.threads[0].link, 'https://app.t3.codes/threads/store%3A1/blue%3A0')
  assert.equal(empty.draft, 't3code://new/draft?environmentId=store%3A1&projectId=art%3A2')
  assert.doesNotMatch(text, /\/examples|invented-|verification|oauth/)
  assert.equal(settings.signed, 1)
  assert.equal(settings.revoked, 0)
  assert.deepEqual(calls(), [])
  const { settings: config, raw } = readSettings(file)
  assert.equal(config.t3Port, port)
  assert.deepEqual(config.machines, [{ name: 'Shop computer', environment: 'store:1', via: 't3' }])
  assert.doesNotMatch(raw!, /invented|access_token|code_verifier|oauth/)
  assert.ok(requests.every(item => item.name === 't3_environment_links' || item.args.environmentId === 'store:1'))
  assert.equal(requests.filter(item => item.name === 't3_thread_list').length, 3)
  configure({ ...config, port: Number(new URL(server.url).port) })
  const list = await cli(env, ['list', '--machine', 'Shop computer'])
  assert.equal(list.code, 0, list.stderr)
  assert.match(list.stdout, /Posters · Shop computer · needs you/)
  assert.equal((await cli(env, ['path', 'Posters'])).stdout, '/examples/Shop/Posters\n')
  assert.equal((await cli(env, ['hide', 'Posters'])).code, 0)
  const hidden = (await settled(server.url)).data
  assert.equal(hidden.groups[0].projects.length, 1)
  assert.equal(requests.at(-1)?.args.projectId, 'art:2')
  assert.equal((await server.stop()).code, 0)
  assert.equal(settings.closed, 1)
  assert.equal(settings.revoked, 1)
})

test('Declined, overbroad or broken sign-ins never import data or save credentials', async t => {
  const { run, settings, file, requests } = await peer(t)
  for (const mode of ['redirect', 'other issuer', 'deny', 'too broad']) {
    settings.mode = mode
    if (mode === 'too broad') settings.scope = 'orchestration:read orchestration:operate'
    const result = await run(['init', '--t3', '--yes'])
    assert.equal(result.code, 1, mode + ' ' + result.stderr)
    assert.equal(existsSync(file), false)
  }
  assert.equal(settings.signed, 2)
  assert.equal(settings.exchanges, 1)
  assert.equal(settings.revoked, 1)
  assert.deepEqual(requests, [])
})

test('Reject unsafe paths, oversized responses, expired links and repeated cursors, and revoke each grant', async t => {
  const { run, settings, projects, file } = await peer(t)
  for (const mode of ['oversize', 'repeat', 'expired', 'unsafe path']) {
    settings.mode = mode
    if (mode === 'unsafe path') projects[0]!.workspaceRoot = '/example/../wrong'
    const result = await run(['init', mode === 'expired' ? '--linked' : '--t3', '--yes'])
    assert.equal(result.code, 1, mode + ' ' + result.stderr)
    assert.equal(existsSync(file), false)
  }
  assert.equal(settings.closed, 4)
  assert.equal(settings.revoked, 4)
})

test('A public Connect URL is never followed. An explicit local port works and a revocation error is visible', async t => {
  const { run, settings, stub, file, port } = await peer(t)
  stub('t3', 'console.log(JSON.stringify({ url: "https://example.invalid/mcp", connect: true }))')
  assert.match((await run(['init', '--t3', '--yes'])).stderr, /--t3-port/)
  assert.equal(existsSync(file), false)
  settings.mode = 'revocation fails'
  const result = await run(['init', '--t3', '--t3-port', String(port), '--yes'])
  assert.equal(result.code, 0)
  assert.match(result.stderr, /Could not revoke.*Sharing & access/)
  assert.equal(readSettings(file).settings.t3Port, undefined)
})

test('A linked machine needs its environment and project IDs and cannot also have an SSH host', () => {
  const machine = { name: 'Desk', via: 't3', environment: 'shop' }
  const project = { name: 'Books', machine: 'Desk', path: '/example/shop', t3: 'art' }
  const parse = (m: object, p: object) => parseSettings(JSON.stringify({ machines: [m], groups: [{ name: 'Print', projects: [p] }] }))
  assert.doesNotThrow(() => parse(machine, project))
  for (const bad of [{ host: 'alias' }, { environment: undefined }, { via: 'unknown' }]) {
    assert.throws(() => parse({ ...machine, ...bad }, project))
  }
  for (const bad of [{ t3: undefined }, { t3: 'bad/path' }, { path: '~/only' }]) {
    assert.throws(() => parse(machine, { ...project, ...bad }))
  }
})
