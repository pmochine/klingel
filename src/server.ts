import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { languages } from '../public/languages.js'
import { record, type Settings } from './config.ts'
import type { Live, Snapshot } from './live.ts'
import { logger, type Log } from './log.ts'
import { defaultPort, fillNames, initCommand } from './meta.ts'
import { openProject, type Open } from './open.ts'

const assets = new Map([
  ['/', 'text/html; charset=utf-8'],
  ['/app.js', 'text/javascript; charset=utf-8'],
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
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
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

// Opening windows works only from this page on the machine itself, never through a proxy or another site.
function mayOpen(request: IncomingMessage) {
  return !proxied(request) && request.headers.origin === 'http://' + request.headers.host
    && request.headers['content-type'] === 'application/json'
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
  live: () => Live
  port?: number
  demo?: boolean
  log?: Log
  open?: Open
}

export async function serve({ live, port, demo = false, log = logger(), open }: ServeOptions) {
  const files = new Map<string, Buffer>()
  const server = createServer({
    requireHostHeader: false, headersTimeout: 5_000, requestTimeout: 10_000,
  }, async (request, response) => {
    function send(code: number, data: string | Buffer, type = 'text/plain; charset=utf-8') {
      response.writeHead(code, { ...headers, 'Content-Type': type, 'Content-Length': Buffer.byteLength(data) })
      response.end(request.method === 'HEAD' ? undefined : data)
    }
    try {
      const { settings, overview, configError } = live()
      if (!allowed(request, settings)) return send(403, 'Access denied')
      if (request.method === 'POST' && request.url === '/api/open') {
        // The demo opens nothing, its chats live inside the page.
        if (demo || !mayOpen(request)) return send(403, 'Access denied')
        const order = await readOrder(request)
        const target = order && (order.place === 't3' || settings.herdr) && overview.locate(order.id)
        if (!order || !target) return send(400, 'Unknown project')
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
      if (path === '/api/projects') {
        if (request.headers['sec-fetch-site'] === 'cross-site') return send(403, 'Access denied')
        const data = await overview.get()
        const snapshot: Snapshot = {
          ...data, demo, herdr: settings.herdr === true, configError,
          setup: data.groups.some(group => group.projects.length) ? null : initCommand,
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
      send(200, files.get(path)!, type)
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
