import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http'
import { createConnection } from 'node:net'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { catalog } from '../src/config.ts'
import { fixed } from '../src/live.ts'
import { logger } from '../src/log.ts'
import { createOverview } from '../src/overview.ts'
import { serve } from '../src/server.ts'
import { parseThreads } from '../src/threads.ts'
import { productName } from '../src/meta.ts'
import { home } from './helpers.ts'

const host = 'desk.test.ts.net:8453'
const login = 'reader@example.org'
const identity = { Host: host, 'Tailscale-User-Login': login }

async function setup(t: TestContext, t3Frontend = false) {
  const file = join(home(t).folder, 'test.log')
  const log = logger(file)
  const settings = { t3Frontend, hosts: [host], allowedLogins: [login], groups: [
    { name: 'Color', projects: [
      { name: 'Ink', path: '/sample/secret', hidden: true },
      { name: 'Press', path: '/sample/visible' },
    ] },
  ] }
  const paths: string[] = []
  const overview = createOverview(catalog(settings), {
    async readThreads(path) {
      paths.push(path)
      return parseThreads([{
        title: '<script>hostile()</script>', link: 'javascript:hostile()', threadId: 'red',
        status: 'running', settled: false, snoozed: false,
      }])
    },
    async readSession() { throw new Error('Must not be called') },
  })
  const server = await serve({ live: fixed(settings, overview), port: 0, log })
  t.after(() => { server.close(); server.closeAllConnections() })
  log('start')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  assert.equal(address.address, '127.0.0.1')
  const port = address.port

  function query(headers: OutgoingHttpHeaders = {}, method = 'GET', path = '/api/projects') {
    return new Promise<{ code: number, body: string, headers: IncomingHttpHeaders }>((resolve, reject) => {
      request({ host: '127.0.0.1', port, path, headers, method }, response => {
        let body = ''
        response.setEncoding('utf8')
        response.on('data', chunk => { body += chunk })
        response.on('end', () => resolve({ code: response.statusCode!, body, headers: response.headers }))
      }).on('error', reject).end()
    })
  }
  function raw(headers: string) {
    return new Promise<string>((resolve, reject) => {
      let text = ''
      const socket = createConnection(port, '127.0.0.1', () =>
        socket.write(`GET /api/projects HTTP/1.1\r\nConnection: close\r\n${headers}\r\n\r\n`))
      socket.on('error', reject).on('data', data => { text += data }).on('end', () => resolve(text))
    })
  }
  return { query, raw, paths, file, log, overview }
}

test('Through a proxy only an allowed host together with an allowed login gets data', async t => {
  const { query, paths } = await setup(t)
  for (const fields of [
    { Host: host }, { ...identity, 'Tailscale-User-Login': 'other@example.org' },
    { ...identity, Host: 'other.test' }, { ...identity, Host: host + '.evil' },
    { ...identity, Host: 'desk.test.ts.net:8443' },
    { ...identity, Host: '127.0.0.1.evil' }, { Host: 'localhost:123' },
    { Host: 'localhost', 'X-Forwarded-For': '192.0.2.1' },
    { Host: '127.0.0.1', 'Tailscale-User-Login': 'stranger' },
    { ...identity, 'Sec-Fetch-Site': 'cross-site' },
  ]) assert.equal((await query(fields)).code, 403)
  assert.equal((await query({ Host: host }, 'HEAD', '/links.js')).code, 403)
  assert.equal((await query({ Host: host }, 'GET', '/')).code, 403)
  assert.equal(paths.length, 0)
  for (const headers of [{}, { Host: 'LOCALHOST' }, { Host: '127.0.0.1' }, identity]) {
    assert.equal((await query(headers)).code, 200)
  }
  assert.deepEqual(paths, ['/sample/visible'])
})

test('Missing or repeated host and identity headers are refused', async t => {
  const { raw } = await setup(t)
  for (const fields of [
    'Accept: */*', 'Host: localhost\r\nHost: other.test',
    `Host: ${host}\r\nTailscale-User-Login: ${login}\r\nTailscale-User-Login: ${login}`,
  ]) assert.match(await raw(fields), /^HTTP\/1.1 403 /)
})

test('Only GET and HEAD, a fixed list of files and strict security headers', async t => {
  const { query } = await setup(t)
  for (const method of ['POST', 'DELETE', 'PUT', 'PATCH', 'OPTIONS']) {
    const response = await query({}, method)
    assert.equal(response.code, 405)
    assert.equal(response.headers.allow, 'GET, HEAD')
  }
  for (const path of ['/../AGENTS.md', '/%2e%2e/package.json', '/src/main.ts', '/links.d.ts', '/api/projects/more',
    '/languages.d.ts', '/locales/other.json', '/locales/../package.json']) {
    assert.equal((await query({}, 'GET', path)).code, 404)
  }
  const head = await query(identity, 'HEAD')
  assert.equal(head.code, 200)
  assert.equal(head.body, '')
  assert.ok(Number(head.headers['content-length']) > 0)
  const { headers } = await query({}, 'GET', '/links.js')
  const csp = headers['content-security-policy']
  assert.ok(typeof csp === 'string')
  assert.match(csp, /default-src 'none'/)
  assert.match(csp, /script-src 'self'/)
  assert.match(csp, /frame-ancestors 'none'/)
  assert.doesNotMatch(csp, /unsafe|https:|data:|\*/)
  assert.equal(headers['cache-control'], 'no-store')
  assert.equal(headers['referrer-policy'], 'no-referrer')
  assert.equal(headers['access-control-allow-origin'], undefined)
  for (const path of ['/', '/manifest.webmanifest']) {
    const page = await query({}, 'GET', path)
    assert.doesNotMatch(page.body, /\{\{/)
    assert.match(page.body, new RegExp(productName))
  }
})

test('Hidden projects are absent from API and log, errors leak no paths or titles', async t => {
  const { query, file, log, overview } = await setup(t)
  const { body, headers } = await query()
  assert.match(headers['content-type']!, /application\/json/)
  assert.match(body, /Press/)
  assert.match(body, /<script>hostile/)
  assert.doesNotMatch(body, /Ink|secret|\/sample|javascript:|example\.org/)
  overview.get = async () => { throw new Error('/sample/secret Ink private') }
  const error = await query()
  assert.equal(error.code, 500)
  assert.doesNotMatch(error.body, /secret|Ink|private/)
  assert.doesNotMatch(readFileSync(file, 'utf8'), /Ink|secret|sample|private|example\.org/)
  for (let i = 0; i < 3100; i++) log('error')
  assert.ok(statSync(file).size <= 128 * 1024)
})

test('Only the opt-in loopback sidebar accepts the T3 desktop ancestor', async t => {
  const live = fixed({ groups: [], hosts: [host], allowedLogins: [login] })
  const server = await serve({ live, port: 0 })
  t.after(() => { server.close(); server.closeAllConnections() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  async function policy(path = '/?t3', permitted = false) {
    const response = await fetch(origin + path)
    const csp = response.headers.get('content-security-policy')!
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('x-frame-options'), permitted ? null : 'DENY')
    assert.equal(response.headers.get('access-control-allow-origin'), null)
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin')
    assert.match(csp, /script-src 'self'; style-src 'self'; connect-src 'self'/)
    assert.equal(csp.split('; ').at(-1), permitted ? 'frame-ancestors t3code://app' : "frame-ancestors 'none'")
  }
  await policy()
  live().settings.t3Frontend = true
  await policy('/?t3', true)
  await policy('/')
  await policy('/?t3&other')
  await policy('/api/projects')
  live().configError = true
  await policy()
})

test('A proxy cannot use the sidebar exception', async t => {
  const { query } = await setup(t, true)
  const { headers, code } = await query(identity, 'GET', '/?t3')
  assert.equal(code, 200)
  assert.equal(headers['x-frame-options'], 'DENY')
})
