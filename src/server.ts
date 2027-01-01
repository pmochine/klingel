import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { languages } from '../public/languages.js'
import { record, type Settings } from './config.ts'
import type { Live, Snapshot } from './live.ts'
import { logger, type Log } from './log.ts'
import { GroupConflict } from './manage.ts'
import { defaultPort, fillNames, initCommand } from './meta.ts'
import { editNames, names, revision } from './names.ts'
import { headless, openProject, type Open } from './open.ts'

const assets = new Map([
  ['/', 'text/html; charset=utf-8'],
  ['/app.js', 'text/javascript; charset=utf-8'],
  ['/names.js', 'text/javascript; charset=utf-8'],
  ['/theme.js', 'text/javascript; charset=utf-8'],
  ['/languages.js', 'text/javascript; charset=utf-8'],
  ['/i18n.js', 'text/javascript; charset=utf-8'],
  ['/demo.js', 'text/javascript; charset=utf-8'],
  ['/links.js', 'text/javascript; charset=utf-8'],
  ['/style.css', 'text/css; charset=utf-8'],
  ['/manifest.webmanifest', 'application/manifest+json'],
  ['/icon.svg', 'image/svg+xml'],
  ['/icon-192.png', 'image/png'],
  ['/icon-512.png', 'image/png'],
  ['/apple-touch-icon.png', 'image/png'],
])
for (const code of Object.keys(languages)) assets.set(`/locales/${code}.json`, 'application/json; charset=utf-8')
const headers = {
  'Content-Security-Policy': [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'",
    "img-src 'self'", "manifest-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
}

const blocked = { ...headers, 'X-Frame-Options': 'DENY' }
const sidebar = {
  ...headers,
  'Content-Security-Policy': headers['Content-Security-Policy'].replace("frame-ancestors 'none'", 'frame-ancestors t3code://app'),
}

function proxied(request: IncomingMessage) {
  return Object.keys(request.headers).some(key =>
    key === 'forwarded' || key.startsWith('x-forwarded-') || key.startsWith('tailscale-'))
}

function allowed(request: IncomingMessage, settings: Settings) {
  const fields = request.headersDistinct
  if (fields.host?.length !== 1) return false
  const host = fields.host[0]!.toLowerCase()
  const local = ['127.0.0.1', 'localhost'].some(name => host === name || host === `${name}:${request.socket.localPort}`)
  if (local && !proxied(request)) return true
  const login = fields['tailscale-user-login']
  return settings.hosts?.some(item => item.toLowerCase() === host)
    && login?.length === 1 && settings.allowedLogins?.includes(login[0]!)
}

// Only the direct loopback page may open windows or use the editor.
function directPage(request: IncomingMessage) {
  const fields = request.headersDistinct
  const host = fields.host?.[0]?.toLowerCase()
  const port = request.socket.localPort
  const suffix = port === 80 ? '' : ':' + port
  if (proxied(request)) return false
  if (fields.host?.length !== 1 || (host !== '127.0.0.1' + suffix && host !== 'localhost' + suffix)) return false
  const site = fields['sec-fetch-site']
  if (site && (site.length !== 1 || site[0] !== 'same-origin')) return false
  const origin = fields.origin
  if (!origin) return request.method === 'GET'
  return origin.length === 1 && origin[0] === 'http://' + host
}

function mayEdit(request: IncomingMessage, state: Live, demo: boolean) {
  return !state.configError && state.editor?.memory === demo && directPage(request)
}

const editLimit = 1024
async function readEdit(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  if (Number(request.headers['content-length']) > editLimit) return { tooLarge: true } as const
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > editLimit) return { tooLarge: true } as const
    chunks.push(chunk)
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    if (record(value)) return { value }
  } catch { /* Invalid JSON or UTF-8. */ }
  return null
}

async function readOrder(request: IncomingMessage) {
  let text = ''
  for await (const chunk of request) {
    text += String(chunk)
    if (text.length > 200) return null
  }
  try {
    const order: unknown = JSON.parse(text)
    if (record(order) && typeof order.id === 'string' && (order.target === 't3' || order.target === 'herdr')) {
      return { id: order.id, place: order.target } as const
    }
  } catch { /* The caller answers invalid requests. */ }
  return null
}

export interface ServeOptions {
  live: (() => Live) & { current?: () => Promise<Live> }
  port?: number
  demo?: boolean
  log?: Log
  open?: Open
  linksOnly?: boolean
}

export async function serve({ live, port, demo = false, log = logger(), open, linksOnly = !open && headless() }: ServeOptions) {
  const latest = live.current ?? live
  const files = new Map<string, Buffer>()
  const token = randomBytes(32).toString('base64url')
  let saving = false
  const server = createServer({
    requireHostHeader: false, headersTimeout: 5_000, requestTimeout: 10_000,
  }, async (request, response) => {
    function send(code: number, data: string | Buffer, type = 'text/plain; charset=utf-8', policy: typeof headers = blocked) {
      response.writeHead(code, { ...policy, 'Content-Type': type, 'Content-Length': Buffer.byteLength(data) })
      response.end(request.method === 'HEAD' ? undefined : data)
    }
    try {
      const state = await latest()
      const { settings, overview, configError } = state
      if (!allowed(request, settings)) return send(403, 'Access denied')
      if (request.url === '/api/names') {
        if (request.method !== 'GET' && request.method !== 'POST') {
          response.setHeader('Allow', 'GET, POST')
          return send(405, 'Method not allowed')
        }
        if (!mayEdit(request, state, demo) || !state.editor) return send(403, 'Access denied')
        const json = 'application/json; charset=utf-8'
        if (request.method === 'GET') return send(200, JSON.stringify(names(settings, token)), json)
        const fields = request.headersDistinct
        const proof = fields['x-edit-token']
        if (proof?.length !== 1 || proof[0] !== token) return send(403, 'Access denied')
        const type = fields['content-type']
        if (type?.length !== 1 || type[0] !== 'application/json' || fields['content-encoding']) {
          return send(415, 'Expected JSON')
        }
        const body = await readEdit(request)
        if (!body) return send(400, 'Invalid edit')
        if (body.tooLarge) {
          response.setHeader('Connection', 'close')
          return send(413, 'Edit too large')
        }
        // The file or access rules can change while the body arrives.
        const current = await latest()
        if (!allowed(request, current.settings) || !mayEdit(request, current, demo)) return send(403, 'Access denied')
        // Concurrent requests may have shared the same file read. Hold the revision through reload.
        if (saving || current.settings !== settings || body.value.revision !== revision(settings)) return send(409, 'Changed')
        try {
          const edit = editNames(settings, body.value)
          if (!edit) return send(400, 'Invalid edit')
          saving = true
          state.editor.save(edit.draft)
          return send(200, JSON.stringify({ ...names((await latest()).settings, token), savedId: edit.id }), json)
        } catch (error) {
          if (error instanceof GroupConflict) return send(422, 'Group name in use')
          throw error
        } finally {
          saving = false
        }
      }
      if (request.method === 'POST' && request.url === '/api/open') {
        // The demo opens nothing, its chats live inside the page.
        if (demo || !directPage(request) || request.headers['content-type'] !== 'application/json') return send(403, 'Access denied')
        const order = await readOrder(request)
        const target = order && (order.place === 't3' || settings.herdr) && overview.locate(order.id)
        if (!order || !target) return send(400, 'Unknown project')
        if (linksOnly) return send(403, 'No desktop')
        if (!await overview.connected(order.id)) return send(409, 'Not connected')
        const current = await latest()
        if (current.overview !== overview || !allowed(request, current.settings)) return send(409, 'Changed')
        try {
          await (open ?? ((place, to) => openProject(place, to, { cmux: settings.cmux })))(order.place, target)
          return send(200, 'Opened')
        } catch {
          log('open')
          return send(502, 'Could not open')
        }
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.setHeader('Allow', 'GET, HEAD')
        return send(405, 'Method not allowed')
      }
      const path = request.url?.split('?', 1)[0] ?? ''
      const check = /^\/api\/connected\/([0-9a-f]{20})$/.exec(path)
      if (check && !demo) {
        if (request.headers['sec-fetch-site'] === 'cross-site') return send(403, 'Access denied')
        const connected = await overview.connected(check[1]!)
        return send(200, JSON.stringify({ connected }), 'application/json; charset=utf-8')
      }
      if (path === '/api/projects') {
        if (request.headers['sec-fetch-site'] === 'cross-site') return send(403, 'Access denied')
        const data = await overview.get()
        const canEdit = mayEdit(request, state, demo)
        const anyVisible = data.groups.some(group => group.projects.length)
        const canRestore = canEdit && settings.groups.some(group => group.hidden || group.projects.length)
        const snapshot: Snapshot = {
          ...data, demo, canEdit, editRevision: canEdit ? revision(settings) : undefined,
          herdr: settings.herdr === true, configError,
          ...(settings.machines?.length ? { machines: true } : {}),
          ...((linksOnly || proxied(request)) && !demo ? { linksOnly: true } : {}),
          setup: anyVisible || canRestore ? null : initCommand,
        }
        return send(200, JSON.stringify(snapshot), 'application/json; charset=utf-8')
      }
      const type = assets.get(path)
      if (!type) return send(404, 'Not found')
      const file = path === '/' ? '/index.html' : path
      if (!files.has(path)) {
        const data = readFileSync(new URL('../public' + file, import.meta.url))
        files.set(path, /\.(html|webmanifest)$/.test(file) ? Buffer.from(fillNames(data.toString())) : data)
      }
      const embed = request.url === '/?t3' && settings.t3Frontend === true && !configError && !proxied(request)
        && request.headers.host === new URL('http://127.0.0.1:' + request.socket.localPort).host
      send(200, files.get(path)!, type, embed ? sidebar : blocked)
    } catch {
      log('error')
      if (!response.headersSent) send(500, 'Data not available')
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port ?? live().settings.port ?? defaultPort, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  return server
}
