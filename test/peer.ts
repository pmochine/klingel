import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { T3Session } from '../src/t3.ts'
import { productName } from '../src/meta.ts'
import { main } from './helpers.ts'
import { fakeMachines } from './ssh-fake.ts'

export async function peer(t: TestContext) {
  const local = fakeMachines(t)
  const requests: { name: string, args: Record<string, unknown> }[] = []
  const settings = { scope: 'orchestration:read', mode: 'online', exchanges: 0, closed: 0, revoked: 0, signed: 0, initialized: 0, registrations: 0 }
  const projects = [
    { id: 'art:1', workspaceRoot: join(local.folder, 'Disk One', 'Shop', 'Posters'), title: 'Prints' },
    { id: 'art:2', workspaceRoot: join(local.folder, 'Disk Two', 'Events', 'Party'), title: 'Party' },
  ]
  const linked = [
    { id: 'art:1', workspaceRoot: '/examples/Shop/Posters', title: 'Pictures' },
    { id: 'art:2', workspaceRoot: '/examples/Shop/Returns', title: 'New requests' },
  ]
  const links = [{ environmentId: 'store:1', label: 'Shop computer', status: 'reachable' }]
  let origin = ''
  let redirect = ''
  let challenge = ''
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, origin)
    const raw: Buffer[] = []
    for await (const chunk of req) raw.push(chunk)
    const body = Buffer.concat(raw).toString()
    const form = new URLSearchParams(body)
    const json = (value: object, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    const route = url.pathname
    if (route === '/.well-known/oauth-authorization-server') {
      if (settings.mode === 'redirect') {
        res.writeHead(302, { Location: origin + '/outside' })
        return res.end()
      }
      return json({
        issuer: origin, code_challenge_methods_supported: ['S256'],
        authorization_endpoint: origin + '/oauth/mcp/authorize',
        registration_endpoint: origin + '/oauth/mcp/register',
        token_endpoint: (settings.mode === 'other issuer' ? origin + '/outside' : origin) + '/oauth/mcp/token',
        revocation_endpoint: origin + '/oauth/mcp/revoke',
      })
    }
    if (route === '/oauth/mcp/register') {
      settings.registrations++
      const registration = JSON.parse(body)
      assert.equal(registration.client_name, productName)
      assert.equal(registration.token_endpoint_auth_method, 'none')
      redirect = registration.redirect_uris[0]
      assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/)
      return json({ client_id: 'invented.client' }, 201)
    }
    if (route === '/oauth/mcp/authorize') {
      settings.signed++
      const q = url.searchParams
      assert.equal(q.get('scope'), 'orchestration:read')
      assert.equal(q.get('resource'), origin + '/mcp')
      assert.equal(q.get('redirect_uri'), redirect)
      assert.equal(q.get('code_challenge_method'), 'S256')
      assert.equal(q.get('response_type'), 'code')
      challenge = q.get('code_challenge')!
      const callback = new URL(redirect)
      callback.searchParams.set('state', q.get('state')!)
      callback.searchParams.set('iss', origin)
      callback.searchParams.set(settings.mode === 'deny' ? 'error' : 'code', 'invented-code')
      res.writeHead(302, { Location: callback.href })
      return res.end()
    }
    if (route === '/oauth/mcp/token') {
      assert.equal(form.get('code'), 'invented-code')
      assert.equal(form.get('grant_type'), 'authorization_code')
      assert.equal(form.get('client_id'), 'invented.client')
      assert.equal(form.get('redirect_uri'), redirect)
      assert.equal(form.get('resource'), origin + '/mcp')
      assert.equal(createHash('sha256').update(form.get('code_verifier')!).digest('base64url'), challenge)
      settings.exchanges++
      if (settings.mode === 'cancel exchange') void session.close()
      return json({ token_type: 'Bearer', access_token: 'invented-grant', expires_in: 2592000, scope: settings.scope })
    }
    if (route === '/oauth/mcp/revoke') {
      assert.equal(form.get('token'), 'invented-grant')
      settings.revoked++
      res.writeHead(settings.mode === 'revocation fails' ? 500 : 200)
      return res.end()
    }
    assert.equal(route, '/mcp')
    assert.equal(req.headers.authorization, 'Bearer invented-grant')
    assert.match(req.headers.accept!, /text\/event-stream/)
    if (req.method === 'DELETE') {
      settings.closed++
      return res.end()
    }
    const message = JSON.parse(body)
    if (message.method === 'initialize') {
      assert.equal(req.headers['mcp-session-id'], undefined)
      settings.initialized++
      if (settings.mode === 'cannot restore' && settings.initialized > 1) return json({}, 503)
      res.setHeader('Mcp-Session-Id', 'invented-session-' + settings.initialized)
      return json({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } })
    }
    const sessionId = req.headers['mcp-session-id']
    if (sessionId !== 'invented-session-' + settings.initialized) return json({}, 404)
    assert.equal(req.headers['mcp-protocol-version'], '2025-06-18')
    if (message.method === 'notifications/initialized') {
      res.writeHead(202)
      return res.end()
    }
    assert.equal(message.method, 'tools/call')
    const { name, arguments: args } = message.params
    requests.push({ name, args })
    const reply = (value: object) => {
      if (settings.mode === 'invalid data') return res.end('bad data')
      const result = args.cursor === 1 ? { content: [{ type: 'text', text: JSON.stringify(value) }] } : { structuredContent: value }
      const payload = { jsonrpc: '2.0', id: message.id, result }
      if (!args.cursor) return json(payload)
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
      res.end(': hello\r\n\r\nevent: message\r\ndata: ' + JSON.stringify(payload) + '\r\n\r\n')
    }
    if (settings.mode === 'oversize') return res.end('x'.repeat(2_100_000))
    if (name === 't3_environment_links') return reply({
      environmentId: 'desk', links: settings.mode === 'expired' ? [{ ...links[0], status: 'expired' }] : links,
    })
    if (name === 't3_project_list') {
      if (args.environmentId) assert.equal(args.environmentId, 'store:1')
      const list = args.environmentId ? linked : projects
      return reply({
        projects: [list[args.cursor]],
        nextCursor: settings.mode === 'repeat' ? 0 : args.cursor === 0 ? 1 : null,
      })
    }
    assert.equal(name, 't3_thread_list')
    assert.equal(args.environmentId, 'store:1')
    assert.equal(args.excludeLocalSubagents, true)
    assert.ok(['art:1', 'art:2', 'art:3'].includes(args.projectId))
    if (settings.mode === 'revoked') return json({}, 401)
    if (settings.mode === 'lost' || ((settings.mode === 'restart' || settings.mode === 'cannot restore') && settings.initialized === 1)) return json({}, 404)
    if (settings.mode === 'busy' && args.projectId !== 'art:1') return
    if (settings.mode === 'partial outage' && args.projectId === 'art:2') return
    if (settings.mode === 'offline' || settings.mode === 'partial outage') return json({ error: 'invented-private-diagnostic' }, 503)
    if (settings.mode === 'large project' && args.projectId === 'art:2') {
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    if (settings.mode === 'large batch') {
      return reply({ projectId: args.projectId, nextCursor: null, padding: 'x'.repeat(1_500_000), threads: [] })
    }
    const large = settings.mode === 'large project' && args.projectId === 'art:1'
    const hasChat = args.projectId === 'art:1'
    return reply({
      projectId: args.projectId, nextCursor: hasChat && args.cursor < (large ? 4 : 1) ? args.cursor + 1 : null,
      ...(large && { padding: 'x'.repeat(1_800_000) }),
      threads: hasChat ? [{
        threadId: 'blue:' + args.cursor, title: settings.mode === 'invalid title' ? 23 : 'Weekend sale', projectId: args.projectId,
        link: '[Sale](t3-thread://v2/store%3A1/blue%3A0)', status: 'idle',
        waitingForInput: true, settled: !!args.cursor, snoozed: false,
      }] : [],
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const session = new T3Session()
  t.after(async () => { await session.close(); server.close(); server.closeAllConnections() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const port = address.port
  origin = 'http://127.0.0.1:' + port
  local.stub('t3', `
    if (process.env.T3CODE_HOME !== ${JSON.stringify(local.env.T3CODE_HOME)}) process.exit(1)
    if (process.argv.slice(2).join(' ') !== 'mcp url --json') process.exit(1)
    console.log(JSON.stringify({ url: '${origin}/mcp', connect: false }))
  `)

  async function login() {
    let confirmation: Promise<string> | undefined
    const mock = t.mock.method(console, 'error', (text: string) => {
      const link = text.split('\n')[1]
      if (link?.startsWith(origin + '/oauth/mcp/authorize?')) {
        confirmation = fetch(link).then(reply => reply.text()).catch(() => '')
      }
    })
    try {
      await session.login(port, 'linked')
      return session
    } finally {
      mock.mock.restore()
      if (confirmation) assert.match(await confirmation, /Return to .* in your terminal/)
    }
  }

  async function run(args: string[], serving = false, interactive = false) {
    // Give piped test processes the same three terminal flags as an interactive launch.
    const tty = 'for (const fd of [process.stdin, process.stdout, process.stderr]) Object.defineProperty(fd,"isTTY",{value:true})'
    const flags = interactive ? ['--import', 'data:text/javascript,' + encodeURIComponent(tty)] : []
    const child = spawn(process.execPath, [...flags, main, ...args], { cwd: local.folder, env: local.env, stdio: ['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    const exit = once(child, 'exit').then(([code]) => { clearTimeout(timer); return code })
    t.after(() => { if (child.exitCode === null) child.kill('SIGKILL') })
    let stdout = ''
    let stderr = ''
    let checking: Promise<void> | undefined
    async function approve(link: string) {
      assert.equal(new URL(link).origin, origin)
      const approval = await fetch(link, { redirect: 'manual' })
      const callback = new URL(approval.headers.get('location')!)
      assert.equal(callback.origin, new URL(redirect).origin)
      const wrong = new URL(callback.href)
      wrong.searchParams.set('state', 'wrong')
      assert.equal((await fetch(wrong)).status, 403)
      wrong.searchParams.set('state', callback.searchParams.get('state')!)
      wrong.searchParams.set('iss', origin + '/wrong')
      assert.equal((await fetch(wrong)).status, 403)
      assert.equal((await fetch(callback, { method: 'POST' })).status, 403)
      assert.equal((await fetch(callback, { headers: { 'X-Forwarded-Host': 'example.invalid' } })).status, 403)
      const result = await fetch(callback)
      assert.equal(result.status, 200)
      assert.doesNotMatch(await result.text(), /invented-code|invented-grant/)
    }
    child.stderr.on('data', chunk => {
      stderr += chunk
      const link = /http:\/\/127\.0\.0\.1:\d+\/oauth\/mcp\/authorize\?\S+\n/.exec(stderr)?.[0]
      if (link && !checking && settings.mode !== 'no response') checking = approve(link.trim())
    })
    const ready = new Promise<string>(resolve => {
      child.stdout.on('data', chunk => {
        stdout += chunk
        const url = /http:\/\/127\.0\.0\.1:\d+/.exec(stdout)?.[0]
        if (url) resolve(url)
      })
    })
    const finish = async () => {
      const code = await exit
      await checking
      assert.doesNotMatch(stdout + stderr, /invented-grant|invented-session|invented-private|invented-code/)
      return { stdout, stderr, code }
    }
    if (serving) {
      const url = await Promise.race([ready, exit.then(() => '')])
      assert.ok(url, stderr)
      return { url, stop: () => { child.kill(); return finish() }, stdout, stderr, code: null }
    }
    return { ...await finish(), url: '', stop: finish }
  }

  return { ...local, run, login, links, projects, linked, settings, requests, port, session }
}
