import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { Server, ServerResponse } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { command } from '../src/cli.ts'
import { catalog, parseSettings, readSettings } from '../src/config.ts'
import { createOverview } from '../src/overview.ts'
import { createRemotes } from '../src/remotes.ts'
import { cli, settled, start } from './helpers.ts'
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

test('Restart asks for a fresh grant without holding up local folders, and cancellation leaves no grant', async t => {
  const { run, settings, port, configure, folder, stub } = await peer(t)
  const path = join(folder, 'Local')
  mkdirSync(path)
  stub('t3', 'if (process.argv[2] !== "thread") process.exit(1); console.log("[]")')
  configure({
    t3Port: port, machines: [{ name: 'Shop computer', via: 't3', environment: 'store:1' }],
    groups: [{ name: 'Shop', projects: [
      { name: 'Offers', path: '/examples/Shop/Posters', machine: 'Shop computer', t3: 'art:1' },
      { name: 'Delivery', path },
    ] }],
  })
  settings.mode = 'no response'
  const first = await run(['--port', '0'], true, true)
  const initial = (await settled(first.url)).data.groups[0].projects
  assert.equal(initial[0].t3.problem, 'approval')
  assert.equal(initial[0].draft, null)
  assert.equal(initial[1].state, 'quiet')
  assert.equal((await first.stop()).code, 0)
  assert.equal(settings.exchanges, 0)
  settings.mode = 'online'
  for (let i = 1; i <= 2; i++) {
    const next = await run(['--port', '0'], true, true)
    let row
    for (let attempt = 0; attempt < 30; attempt++) {
      row = (await settled(next.url)).data.groups[0].projects[0]
      if (row.state) break
      await delay(50)
    }
    assert.equal(row.state, 'needs_input')
    assert.equal((await next.stop()).code, 0)
    assert.equal(settings.exchanges, i)
    assert.equal(settings.revoked, i)
  }
})

test('The approval tab receives its confirmation even when the last write is delayed', async t => {
  const { login } = await peer(t)
  const end = ServerResponse.prototype.end
  t.mock.method(ServerResponse.prototype, 'end', function (this: ServerResponse, ...args: Parameters<typeof end>) {
    if (!this.req.url?.startsWith('/callback?')) return end.apply(this, args)
    setImmediate(() => end.apply(this, args))
    return this
  })
  await login()
})

test('A declined sign-in can be retried on the same session and closed once', async t => {
  const { login, settings, session, port } = await peer(t)
  settings.mode = 'deny'
  await assert.rejects(login(), /cancelled/)
  settings.mode = 'online'
  await login()
  assert.equal(settings.signed, 2)
  await Promise.all([session.login(port, 'linked'), session.close()])
  assert.equal(session.current, undefined)
  assert.equal(settings.revoked, 1)
})

test('Cancellation before exchange requests no grant', async t => {
  const { login, session, settings } = await peer(t)
  const close = Server.prototype.close
  t.mock.method(Server.prototype, 'close', function (this: Server, ...args: Parameters<typeof close>) {
    void session.close()
    return close.apply(this, args)
  }, { times: 1 })
  await assert.rejects(login(), /cancelled/)
  assert.equal(settings.exchanges, 0)
})

test('Cancellation during exchange revokes the grant and reports cancellation', async t => {
  const { login, settings } = await peer(t)
  settings.mode = 'cancel exchange'
  await assert.rejects(login(), /cancelled/)
  assert.equal(settings.exchanges, 1)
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
  for (const mode of ['oversize', 'repeat', 'expired', 'invalid data', 'unsafe path']) {
    settings.mode = mode
    if (mode === 'unsafe path') for (const item of projects) item.workspaceRoot = '/example/../wrong'
    const result = await run(['init', mode === 'expired' ? '--linked' : '--t3', '--yes'])
    assert.equal(result.code, 1, mode + ' ' + result.stderr)
    assert.equal(existsSync(file), false)
  }
  assert.equal(settings.closed, 5)
  assert.equal(settings.revoked, 5)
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

const machine = { name: 'Studio', via: 't3', environment: 'store:1' } as const
const folders = new Map([['/examples/Prints', 'art:1'], ['/examples/Posters', 'art:2']])

test('A linked batch deadline omits unfinished reads without losing complete ones', async t => {
  const { login, settings } = await peer(t)
  const session = await login()
  settings.mode = 'busy'
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms === 12_000 ? 350 : ms))
  const result = await session.current!.read(machine, folders, new AbortController().signal)
  assert.deepEqual([...result.keys()], ['/examples/Prints'])
  assert.equal(typeof result.get('/examples/Prints'), 'object')
})

test('Two slow linked histories cannot keep the next project waiting across polls', async t => {
  const { login, settings } = await peer(t)
  const session = await login()
  settings.mode = 'busy'
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms === 12_000 ? 350 : ms))
  let now = 0
  const remotes = createRemotes(undefined, () => now, session)
  const projects = ['2', '3', '1'].map(id => ({
    name: 'Print ' + id, path: '/examples/' + id, machine: machine.name, t3: 'art:' + id,
  }))
  const groups = catalog({ machines: [machine], groups: [{ name: 'Art', projects }] })
  const { samples } = remotes.configure(groups).get(machine.name)!
  await remotes.refresh()
  for (now = 30_000; now <= 45_000; now += 15_000) {
    await remotes.refresh()
    const fast = samples.get('/examples/1')!
    assert.equal(fast.value?.state, 'needs_input')
    assert.equal(fast.asOf, now)
  }
  settings.mode = 'online'
  await remotes.refresh()
  assert.ok([...samples.values()].every(item => item.asOf === now))
})

test('Malformed or oversized linked data never disconnects the other project', async t => {
  const { login, settings } = await peer(t)
  const session = await login()
  for (const mode of ['invalid title', 'large project']) {
    settings.mode = mode
    const result = await session.current!.read(machine, folders, new AbortController().signal)
    assert.equal(result.get('/examples/Prints'), 'unreachable', mode)
    assert.equal(typeof result.get('/examples/Posters'), 'object', mode)
  }
  settings.mode = 'large batch'
  const projects = new Map(Array.from({ length: 7 }, (_, i) => ['/examples/' + i, 'art:2'] as const))
  const result = await session.current!.read(machine, projects, new AbortController().signal)
  assert.equal(result.size, 5)
  assert.ok([...result.values()].every(item => typeof item === 'object'))
})

test('A partial linked outage also blocks stale links on the unvisited projects', async t => {
  const { login, settings, requests } = await peer(t)
  const session = await login()
  let now = 0
  const remotes = createRemotes(undefined, () => now, session)
  const projects = [...folders].map(([path, t3]) => ({ name: t3, machine: machine.name, path, t3 }))
  const overview = createOverview(catalog({ machines: [machine], groups: [{ name: 'Art', projects }] }), undefined, () => now, remotes)
  await overview.refresh()
  const rows = () => overview.snapshot().groups[0]!.projects
  assert.ok(rows()[1]!.draft)
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms === 12_000 ? 350 : ms))
  settings.mode = 'partial outage'
  now += 15_000
  await overview.refresh()
  assert.deepEqual(rows().map(item => item.t3.problem), ['disconnected', 'disconnected'])
  assert.equal(rows()[1]!.draft, null)
  assert.equal(rows()[0]!.threads[0]!.title, 'Weekend sale')
  const count = requests.length
  now += 15_000
  await overview.refresh()
  assert.equal(requests.length, count)
  settings.mode = 'online'
  now += 15_000
  await overview.refresh()
  assert.ok(rows()[1]!.draft)
})

test('Parallel linked reads share one fresh MCP session after a server restart', async t => {
  const { login, settings } = await peer(t)
  const session = await login()
  settings.mode = 'restart'
  const result = await session.current!.read(machine, folders, new AbortController().signal)
  assert.equal(settings.initialized, 2)
  assert.equal(settings.exchanges, 1)
  assert.equal(settings.signed, 1)
  assert.deepEqual([...result.values()].map(item => typeof item === 'string' ? item : item.state).sort(), ['needs_input', 'quiet'])
  await session.close()
  assert.equal(settings.revoked, 1)
})

test('A temporary 503 during a shared handshake retries next poll with the same grant', async t => {
  const { login, settings } = await peer(t)
  const session = await login()
  const read = () => session.current!.read(machine, folders, new AbortController().signal)
  settings.mode = 'cannot restore'
  assert.deepEqual([...(await read()).values()], ['disconnected', 'disconnected'])
  assert.equal(settings.initialized, 2)
  settings.mode = 'online'
  assert.ok([...(await read()).values()].every(item => typeof item === 'object'))
  assert.equal(settings.initialized, 3)
  assert.equal(settings.signed, 1)
  assert.equal(settings.exchanges, 1)
})

for (const mode of ['revoked', 'lost']) {
  test('A linked grant needs approval after ' + mode + ' access, without repeated sign-ins', async t => {
    const { login, settings } = await peer(t)
    const session = await login()
    settings.mode = mode
    const result = await session.current!.read(machine, folders, new AbortController().signal)
    assert.deepEqual([...result.values()], ['approval', 'approval'])
    assert.ok(settings.initialized <= 2)
    assert.equal(session.current, undefined)
    assert.equal(settings.signed, 1)
    await session.close()
    assert.equal(settings.revoked, 1)
  })
}

test('A single unsupported project or unknown link status cannot block useful imports', async t => {
  const { run, linked, links, file } = await peer(t)
  linked[0]!.workspaceRoot = 'Q:\\Books\\Sale'
  links.unshift({ environmentId: 'other', label: 'Archive', status: 'paused' })
  const result = await run(['init', '--linked', '--yes'])
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stderr, /Skipped 1 linked computer/i)
  assert.match(result.stderr, /Skipped 1 project/i)
  assert.doesNotMatch(result.stderr + result.stdout, /Q:|Archive/)
  assert.deepEqual(readSettings(file).settings.groups[0]!.projects.map(item => item.name), ['Returns'])
})

test('Long linked labels end on a whole character and never on whitespace', async t => {
  const { run, links, file } = await peer(t)
  for (const end of [' Studio', '🌿 Studio']) {
    links[0]!.label = 'a'.repeat(109) + end
    const result = await run(['init', '--linked', '--yes'])
    assert.equal(result.code, 0, result.stderr)
    const name = readSettings(file).settings.machines![0]!.name
    assert.ok(name.length <= 120 && name === name.trim() && !/\p{Cs}/u.test(name))
    unlinkSync(file)
  }
})

test('A new linked port is previewed and saved even when every project was already known', async t => {
  const { run, port, configure, file } = await peer(t)
  assert.equal((await run(['init', '--linked', '--yes'])).code, 0)
  const initial = readSettings(file).settings
  configure({ ...initial, t3Port: port === 50100 ? 50101 : 50100 })
  const args = ['init', '--linked', '--t3-port', String(port)]
  const preview = await run(args)
  assert.match(preview.stdout, /port.*Preview only/is)
  assert.notEqual(readSettings(file).settings.t3Port, port)
  assert.equal((await run([...args, '--yes'])).code, 0)
  assert.deepEqual(readSettings(file).settings, { ...initial, t3Port: port })
})

test('Without a local t3 command, linked setup offers the explicit local port', async t => {
  const { env, bin, port, run } = await peer(t)
  unlinkSync(join(bin, 't3'))
  const result = await cli(env, ['init', '--linked'])
  assert.equal(result.code, 1)
  assert.match(result.stderr, /t3 command.*PATH.*--t3-port/is)
  assert.equal((await run(['init', '--linked', '--t3-port', String(port), '--yes'])).code, 0)
})

const linkedShop = { name: 'Books', machine: machine.name, path: '/examples/Prints', t3: 'art:1' }

test('JSON, pipelines and unattended servers never start an implicit T3 sign-in', async t => {
  const { run, settings, port, configure, env } = await peer(t)
  const { origin } = await start(t, env, ['--demo'])
  configure({
    port: Number(new URL(origin).port), t3Port: port, machines: [machine],
    groups: [{ name: 'Shop', projects: [linkedShop] }],
  })
  const json = await run(['list', '--json'], false, true)
  const list = await run(['list'])
  const unattended = await run(['--port', '0'], true)
  await settled(unattended.url)
  const output = await unattended.stop()
  assert.equal(settings.registrations, 0)
  assert.equal(JSON.parse(json.stdout)[0].t3.problem, 'approval')
  assert.match(list.stdout, /terminal/i)
  assert.doesNotMatch(json.stderr + list.stderr + output.stderr, /oauth\/mcp/)
})

test('Only a fully linked selection can prompt, with or without a running login service', async t => {
  const { run, settings, port, configure, env, folder, stub } = await peer(t)
  stub('t3', 'console.log("[]")')
  for (const flags of [['--demo'], []]) {
    const { origin } = await start(t, env, flags)
    configure({
      port: Number(new URL(origin).port), t3Port: port, machines: [machine],
      groups: [{ name: 'Shop', projects: [linkedShop, { name: 'Cards', path: folder }] }],
    })
    const before = settings.registrations
    for (const args of [[], ['Cards'], ['--machine', 'local']]) {
      const result = await run(['list', ...args], false, true)
      assert.equal(result.code, 0, result.stderr)
      assert.match(result.stdout, /Cards · quiet/)
      assert.equal(settings.registrations, before)
      if (!args.length) assert.match(result.stdout, /Books · Studio · unknown · sign-in needed[\s\S]*--port 0/)
      else assert.doesNotMatch(result.stdout, /Books/)
    }
    const linked = await run(['list', ...(flags.length ? ['Books'] : ['--machine', 'Studio'])], false, true)
    assert.match(linked.stdout, /Books · Studio · needs you/)
    assert.equal(settings.signed, before + 1)
    assert.equal(settings.revoked, before + 1)
  }
})

test('A login service keeps its port and offers a working foreground command for linked projects', async t => {
  const { run, configure, folder, settings, port, env } = await peer(t)
  const config = { machines: [machine], t3Port: port, groups: [{ name: 'Shop', projects: [linkedShop] }] }
  configure(config)
  const service = await run(['--port', '0', '--log', join(folder, 'service.log')], true)
  configure({ ...config, port: Number(new URL(service.url).port) })
  const row = (await settled(service.url)).data.groups[0].projects[0]
  assert.equal(row.t3.problem, 'approval')
  const opening = await cli(env, ['open', 'Books'])
  const list = await cli(env, ['list'])
  assert.equal(settings.registrations, 0)
  assert.match(opening.stderr, /--port 0/)
  assert.match(list.stdout, /--port 0/)
  const foreground = await run(['--port', '0'], true, true)
  assert.notEqual(foreground.url, service.url)
  for (let attempt = 0; attempt < 30 && !settings.exchanges; attempt++) await delay(50)
  assert.equal((await settled(foreground.url)).data.groups[0].projects[0].state, 'needs_input')
  assert.match((await service.stop()).stderr, /--port 0/)
  await foreground.stop()
})

test('Interactive list and open can read linked projects when the login service has no grant', async t => {
  const { run, login, configure, folder, settings, port } = await peer(t)
  const service = await run(['--port', '0', '--log', join(folder, 'service.log')], true)
  const config = {
    port: Number(new URL(service.url).port), t3Port: port, machines: [machine],
    groups: [{ name: 'Shop', projects: [linkedShop] }],
  }
  configure(config)
  assert.equal((await settled(service.url)).data.groups[0].projects[0].t3.problem, 'approval')
  const result = await run(['list'], false, true)
  assert.match(result.stdout, /Books · Studio · needs you/)
  assert.equal(settings.revoked, 1)
  const session = await login()
  const opening = await command('open', 'Books', { settings: config, session, linksOnly: true })
  assert.ok(opening.includes('t3code://threads/store%3A1/blue%3A0'))
  assert.equal((await settled(service.url)).data.groups[0].projects[0].t3.problem, 'approval')
  await service.stop()
})

test('Import skips a parent reference but keeps a safe local project on the next page', async t => {
  const { run, projects, file } = await peer(t)
  projects[0]!.workspaceRoot = '/examples/../private'
  const result = await run(['init', '--t3', '--yes'])
  assert.equal(result.code, 0)
  assert.match(result.stderr, /Skipped 1 project/)
  const saved = readSettings(file)
  assert.doesNotMatch(saved.raw!, /private|Posters/)
  assert.equal(saved.settings.groups[0]!.projects[0]!.name, 'Party')
})

test('Whitespace and control characters in a linked label cannot reach a terminal or invalidate setup', async t => {
  const { run, links, file } = await peer(t)
  links[0]!.label = '  \u202e\u001b '
  const result = await run(['init', '--linked', '--yes'])
  assert.equal(result.code, 0)
  assert.ok(!result.stdout.includes('\u001b') && !result.stdout.includes('\u202e'))
  assert.equal(readSettings(file).settings.machines![0]!.name, 'Linked')
})

test('Adding the first linked computer to an existing page explains approval and keeps other readers live', async t => {
  const { configure, folder, env, port, stub, settings } = await peer(t)
  const local = { name: 'Cards', path: folder }
  stub('t3', 'console.log("[]")')
  configure({ groups: [{ name: 'Print', projects: [local] }] })
  const { origin } = await start(t, env)
  assert.equal((await settled(origin)).data.groups[0].projects[0].state, 'quiet')
  configure({ port: Number(new URL(origin).port), t3Port: port, machines: [machine],
    groups: [{ name: 'Print', projects: [local, linkedShop] }] })
  const [cards, books] = (await settled(origin)).data.groups[0].projects
  assert.equal(cards.state, 'quiet')
  assert.equal(books.t3.problem, 'approval')
  assert.match((await cli(env, ['list'])).stdout, /--port 0/)
  assert.equal(settings.registrations, 0)
})
