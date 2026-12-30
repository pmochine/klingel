import assert from 'node:assert/strict'
import { request } from 'node:http'
import { test, type TestContext } from 'node:test'
import { findWindow, openProject, type Open } from '../src/open.ts'
import { serve } from '../src/server.ts'
import { example } from './example.ts'

const tree = { windows: [{ ref: 'window:1', workspaces: [
  { ref: 'workspace:1', panes: [{ surfaces: [{ tty: 'ttys001' }] }] },
  { ref: 'workspace:2', panes: [{ surfaces: [{ tty: 'ttys002' }] }] },
] }] }
const processes = '??       herdr --session sheet server\nttys001  herdr --session sheet-two\nttys002  /opt/bin/herdr --session sheet\n'

test('The window belongs to exactly this session, server processes do not count', () => {
  assert.deepEqual(findWindow(tree, processes, 'sheet'), { window: 'window:1', workspace: 'workspace:2' })
  assert.equal(findWindow(tree, processes, 'gone'), null)
})

test('Opening only switches windows and sends nothing', async () => {
  const calls: string[] = []
  const exec = async (command: string, args: string[]) => {
    calls.push([command, ...args].join(' '))
    return command === 'cmux' ? JSON.stringify(tree) : command === '/bin/ps' ? processes : ''
  }
  await openProject('t3', { path: '/sample/a b' }, { exec, platform: 'darwin' })
  assert.deepEqual(calls, ['t3 app /sample/a b', '/usr/bin/open -b com.t3tools.t3code'])
  calls.length = 0
  await openProject('t3', { path: '/sample' }, { exec, platform: 'linux' })
  assert.deepEqual(calls, ['t3 app /sample'])
  calls.length = 0
  const target = { path: '/sample', session: 'sheet', workspace: 'w3' }
  const socketFor = async () => '/sample.sock'
  await openProject('herdr', target, { exec, socketFor })
  assert.deepEqual(calls, ['herdr workspace focus w3'])
  calls.length = 0
  await openProject('herdr', target, { exec, socketFor, cmux: true })
  assert.deepEqual(calls.slice(2), [
    'herdr workspace focus w3', 'cmux select-workspace --workspace workspace:2 --window window:1',
    '/usr/bin/open -b com.cmuxterm.app',
  ])
  await assert.rejects(openProject('herdr', { path: '/sample' }, { exec }))
})

async function running(t: TestContext, settings: object, open: Open) {
  const sample = example()
  await sample.overview.refresh()
  Object.assign(sample.settings, settings)
  const server = await serve({ live: sample.live, port: 0, log: () => {}, open })
  t.after(() => { server.close(); server.closeAllConnections() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return { port: address.port, id: sample.overview.snapshot().groups[0]!.projects[0]!.id }
}

function post(port: number, body: string, headers: Record<string, string>) {
  return new Promise<number>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/api/open', method: 'POST', headers }, response => {
      response.resume().on('end', () => resolve(response.statusCode!))
    }).on('error', reject).end(body)
  })
}

test('Only the own page on this machine may open known projects', async t => {
  const opened: unknown[] = []
  const { port, id } = await running(t, {}, async (...order) => { opened.push(order) })
  const good = { Origin: 'http://127.0.0.1:' + port, 'Content-Type': 'application/json' }
  const order = JSON.stringify({ id, target: 't3' })
  assert.equal(await post(port, order, { ...good, Origin: 'https://evil.example' }), 403)
  assert.equal(await post(port, order, { 'Content-Type': 'application/json' }), 403)
  assert.equal(await post(port, order, { ...good, 'Content-Type': 'text/plain' }), 403)
  assert.equal(await post(port, order, { ...good, 'X-Forwarded-For': '192.0.2.1' }), 403)
  for (const body of ['', 'null', JSON.stringify({ id: 'stranger', target: 't3' }), JSON.stringify({ id, target: 'sh' }), 'x'.repeat(900)]) {
    assert.equal(await post(port, body, good), 400)
  }
  assert.equal(opened.length, 0)
  assert.equal(await post(port, order, { ...good, Host: 'LOCALHOST:' + port }), 403)
  assert.equal(await post(port, order, good), 200)
  assert.deepEqual(opened, [['t3', { path: '/sample/p0', session: 'sample-0', workspace: 'w0' }]])
  assert.equal(await post(port, order, { ...good, Host: 'LOCALHOST:' + port, Origin: 'http://localhost:' + port }), 200)
  assert.equal(opened.length, 2)
})

test('Through Tailscale opening stays blocked, even with an allowed login', async t => {
  const host = 'desk.test.ts.net'
  const { port } = await running(t, { hosts: [host], allowedLogins: ['reader@example.org'] }, async () => assert.fail('Opened'))
  assert.equal(await post(port, '{}', {
    Host: host, Origin: 'http://' + host, 'Content-Type': 'application/json', 'Tailscale-User-Login': 'reader@example.org',
  }), 403)
})
