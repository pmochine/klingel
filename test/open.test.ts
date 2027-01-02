import assert from 'node:assert/strict'
import { request } from 'node:http'
import { test, type TestContext } from 'node:test'
import { openProject, type Open } from '../src/open.ts'
import { serve } from '../src/server.ts'
import { example } from './example.ts'

test('Opening only switches windows and sends nothing', async () => {
  const calls: string[] = []
  const exec = async (command: string, args: string[]) => {
    calls.push([command, ...args].join(' '))
    return ''
  }
  await openProject('/sample/a b', { exec, platform: 'darwin' })
  assert.deepEqual(calls, ['t3 app /sample/a b', '/usr/bin/open -b com.t3tools.t3code'])
  calls.length = 0
  await openProject('/sample', { exec, platform: 'linux' })
  assert.deepEqual(calls, ['t3 app /sample'])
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
  const { port, id } = await running(t, {}, async path => { opened.push(path) })
  const good = { Origin: 'http://127.0.0.1:' + port, 'Content-Type': 'application/json' }
  const order = JSON.stringify({ id })
  assert.equal(await post(port, order, { ...good, Origin: 'https://evil.example' }), 403)
  assert.equal(await post(port, order, { 'Content-Type': 'application/json' }), 403)
  assert.equal(await post(port, order, { ...good, 'Content-Type': 'text/plain' }), 403)
  assert.equal(await post(port, order, { ...good, 'X-Forwarded-For': '192.0.2.1' }), 403)
  for (const body of ['', 'null', JSON.stringify({ id: 'stranger' }), JSON.stringify({ id: [id] }), 'x'.repeat(900)]) {
    assert.equal(await post(port, body, good), 400)
  }
  assert.equal(opened.length, 0)
  assert.equal(await post(port, order, { ...good, Host: 'LOCALHOST:' + port }), 403)
  assert.equal(await post(port, order, good), 200)
  assert.deepEqual(opened, ['/sample/p0'])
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
