import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, relative } from 'node:path'
import { homedir } from 'node:os'
import { configPath } from '../src/meta.ts'
import { cli, home, settled, start } from './helpers.ts'

function configure(folder: string, settings: object) {
  const file = join(folder, relative(homedir(), configPath))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(settings))
}

const one = { groups: [{ name: 'Business', projects: [{ name: 'kite', path: '~/kite' }] }] }

test('Without the t3 command projects stay visible and the reason is named', async t => {
  const { folder, env } = home(t)
  mkdirSync(join(folder, 'kite'))
  configure(folder, one)
  const { origin, output } = await start(t, env)
  assert.match(output(), /t3 command is not on your PATH/)
  const { data } = await settled(origin)
  const project = data.groups[0].projects[0]
  assert.equal(project.name, 'kite')
  assert.equal(project.state, null)
  assert.deepEqual([project.t3.status, project.t3.problem], ['unavailable', 'missing'])
  // Keep list on this test's server, even if a real instance uses the default port.
  configure(folder, { ...one, port: Number(new URL(origin).port) })
  const listed = await cli(env, ['list'])
  assert.equal(listed.code, 0, listed.stderr)
  assert.match(listed.stdout, /kite · unknown/)
  assert.equal((await cli(env, ['path', 'kite'])).stdout, join(folder, 'kite') + '\n')
  const opened = await cli(env, ['open', 'kite'])
  assert.equal(opened.code, 1)
  assert.match(opened.stderr, /Could not open kite/)
})

test('A stopped T3 Code gives a clear state, not a crash, and leaks nothing', async t => {
  const { folder, env, stub } = home(t)
  mkdirSync(join(folder, 'kite'))
  configure(folder, one)
  stub('t3', 'process.stderr.write("No running T3 Code server uses /sample/private."); process.exit(1)')
  const { origin, output } = await start(t, env)
  const { data, text } = await settled(origin)
  assert.equal(data.groups[0].projects[0].t3.problem, 'unreachable')
  assert.doesNotMatch(text + output(), /private/)
})

test('Without a configuration the page gets an instruction, and init needs no restart', async t => {
  const { folder, env, stub } = home(t)
  stub('t3', 'console.log("[]")')
  const { origin, output } = await start(t, env)
  assert.match(output(), /No projects yet/)
  const empty = (await settled(origin)).data
  assert.deepEqual(empty.groups, [])
  assert.match(empty.setup, /init/)
  mkdirSync(join(folder, 'code/work/shop/.git'), { recursive: true })
  assert.equal((await cli(env, ['init', 'code', '--yes'])).code, 0)
  const { data } = await settled(origin)
  assert.equal(data.groups[0].projects[0].name, 'shop')
  assert.equal(data.setup, null)
  configure(folder, { broken: true })
  const broken = (await settled(origin)).data
  assert.equal(broken.configError, true)
  assert.equal(broken.groups[0].projects[0].name, 'shop')
})

test('From stand-in t3 and herdr commands to the HTTP answer', async t => {
  const { folder, env, stub } = home(t)
  const socket = join(folder, '.config/herdr/sessions/k/herdr.sock')
  mkdirSync(dirname(socket), { recursive: true })
  const listener = createServer(connection => connection.end())
  await new Promise<void>((resolve, reject) => listener.once('error', reject).listen(socket, resolve))
  t.after(() => listener.close())
  const path = join(folder, 'Blue & Grey')
  mkdirSync(path)
  configure(folder, { herdr: true, groups: [{ name: 'Business', session: 'k', projects: [{ name: 'kite', path }] }] })
  stub('herdr', `
    if (process.env.HERDR_SOCKET_PATH !== ${JSON.stringify(socket)}) process.exit(1)
    if (process.argv.slice(2).join(' ') === 'workspace focus w1') process.exit(0)
    const result = {
      'workspace list': { workspaces: [{ workspace_id: 'w1', label: 'Sample', agent_status: 'working' }] },
      'pane list': { panes: [{ workspace_id: 'w1', cwd: ${JSON.stringify(path)}, agent_status: 'working' }] },
    }[process.argv.slice(2).join(' ')]
    if (!result) process.exit(1)
    console.log(JSON.stringify({ result }))
  `)
  stub('t3', `
    const args = ['thread', 'list', '--project', ${JSON.stringify(path)}, '--json']
    if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(args)) process.exit(1)
    console.log(JSON.stringify([{
      threadId: 'wave', title: 'New sample', link: 'https://app.t3.codes/threads/sample/wave',
      status: 'running', settled: false, snoozed: false, waitingForInput: true,
      updatedAt: '2026-03-03T11:00:00Z'
    }]))
  `)
  const { origin } = await start(t, env)
  const { data, text } = await settled(origin)
  const project = data.groups[0].projects[0]
  assert.equal(project.state, 'needs_input')
  assert.equal(project.inHerdr, true)
  assert.equal(project.threads[0].link, 'https://app.t3.codes/threads/sample/wave')
  assert.doesNotMatch(text, /Blue|Grey/)

  const marker = join(folder, 'unneeded-read')
  stub('t3', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`)
  const result = await cli(env, ['open', 'kite', '--herdr'])
  assert.equal(result.code, 0, result.stderr)
  assert.equal(existsSync(marker), false)
})

test('The T3 0.1.18 no-match message can name a different spelling of the same folder', async t => {
  const { env, folder, stub } = home(t)
  mkdirSync(join(folder, 'kite'))
  configure(folder, one)
  stub('t3', `
    console.error("No T3 Code project matches '/disk/Summer/kite'. Pass a project id or a path inside a project.")
    process.exitCode = 1
  `)
  const { origin } = await start(t, env)
  const project = (await settled(origin)).data.groups[0].projects[0]
  assert.equal(project.state, 'quiet')
  assert.equal(project.t3.problem, null)
})
