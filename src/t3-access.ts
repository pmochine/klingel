import { createHash, randomBytes } from 'node:crypto'
import { createServer, request } from 'node:http'
import { record } from './config.ts'
import { commandName, productName } from './meta.ts'
import { projectLimit, readJson, SourceError } from './run.ts'

const scope = 'orchestration:read'
const manual = 'If approval went through, revoke it in T3 Code under Settings > Sharing & access.'
const cancelled = () => new Error('T3 Code sign-in was cancelled or timed out.')
export class TransportError extends Error {}
const unavailable = 'Could not reach the local T3 Code MCP server. Check that T3 Code is running.'
const problem = () => new Error(unavailable)

async function localPort(port?: number) {
  if (port !== undefined) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid T3 Code port.')
    return port
  }
  const value = await readJson('t3', ['mcp', 'url', '--json']).catch(error => {
    if (error instanceof SourceError && error.problem === 'missing') {
      throw new Error('The t3 command is not on your PATH. Install it or pass --t3-port with the local T3 Code HTTP port.')
    }
    throw problem()
  })
  const match = record(value) && typeof value.url === 'string'
    && /^http:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{0,4})\/mcp$/.exec(value.url)
  if (!match || Number(match[1]) > 65535) {
    throw new Error('T3 Code did not give a loopback URL. Use --t3-port with its local HTTP port. No external URL was contacted.')
  }
  return Number(match[1])
}

interface Options {
  method?: 'GET' | 'POST' | 'DELETE'
  body?: string
  headers?: Record<string, string>
  signal?: AbortSignal
}

// Dial the IP directly. Ignore proxies, redirects, supplied host names and remote errors.
function send(port: number, path: string, options: Options = {}, limit = 64 * 1024) {
  const timer = AbortSignal.timeout(5_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timer]) : timer
  return new Promise<{ text: string, type: string, session?: string }>((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, path, agent: false, signal, method: options.method ?? 'GET',
      headers: { ...options.headers, ...(options.body && { 'Content-Length': Buffer.byteLength(options.body) }) },
    }, response => {
      const chunks: Buffer[] = []
      let size = 0
      response.on('error', () => reject(new TransportError(unavailable)))
      if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
        response.destroy()
        return reject(Object.assign(new TransportError(unavailable), { status: response.statusCode }))
      }
      response.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > limit) { response.destroy(); reject(problem()); return }
        chunks.push(chunk)
      })
      response.on('end', () => {
        try {
          const session = response.headersDistinct['mcp-session-id']
          if (session && (session.length !== 1 || !/^[!-~]{1,512}$/.test(session[0]!))) throw problem()
          resolve({
            text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
            type: response.headers['content-type'] ?? '', session: session?.[0],
          })
        } catch { reject(problem()) }
      })
    })
    req.on('error', () => reject(new TransportError(unavailable)))
    req.end(options.body)
  })
}

async function json(port: number, path: string, options: Options) {
  const { text } = await send(port, path, options)
  try {
    const value: unknown = JSON.parse(text)
    if (record(value)) return value
  } catch { /* Do not surface response bodies or tokens in errors. */ }
  throw problem()
}

function form(fields: Record<string, string>): Options {
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() }
}

const random = () => randomBytes(32).toString('base64url')

// Only the one-time authorization code goes through this short-lived callback.
// The page server never receives it. An unrelated request cannot end sign-in.
async function approval(port: number, signal: AbortSignal) {
  const origin = 'http://127.0.0.1:' + port
  const metadata = await json(port, '/.well-known/oauth-authorization-server', { signal })
  if (metadata.issuer !== origin || metadata.authorization_endpoint !== origin + '/oauth/mcp/authorize'
    || metadata.registration_endpoint !== origin + '/oauth/mcp/register'
    || metadata.token_endpoint !== origin + '/oauth/mcp/token'
    || metadata.revocation_endpoint !== origin + '/oauth/mcp/revoke'
    || !Array.isArray(metadata.code_challenge_methods_supported)
    || !metadata.code_challenge_methods_supported.includes('S256')) throw problem()

  const state = random()
  const verifier = random()
  let complete!: (code: string | null) => void
  const result = new Promise<string | null>(resolve => { complete = resolve })
  let host = ''
  const callback = createServer({ headersTimeout: 5000, requestTimeout: 5000, maxHeaderSize: 8192 }, (req, res) => {
    function reply(status: number, text: string) {
      res.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff',
        Connection: 'close',
      })
      res.end(text)
    }
    const fields = req.headersDistinct
    if (req.method !== 'GET' || fields.host?.length !== 1 || req.headers.host !== host
      || fields.forwarded || Object.keys(fields).some(key => /^(?:x-forwarded-|tailscale-)/.test(key))
      || !req.url?.startsWith('/callback?')) return reply(403, 'Invalid callback')
    const params = new URLSearchParams(req.url.slice('/callback?'.length))
    if (params.getAll('state').length !== 1 || params.get('state') !== state
      || params.getAll('iss').length !== 1 || params.get('iss') !== origin) return reply(403, 'Invalid callback')
    const code = params.get('code')
    if (!params.has('error') && (!code || !/^[a-zA-Z0-9_-]{1,512}$/.test(code) || params.getAll('code').length !== 1)) {
      return reply(400, 'Invalid code')
    }
    // Do not tear down the callback socket while the confirmation is still being written.
    res.once('close', () => complete(params.has('error') ? null : code))
    reply(200, `Return to ${productName} in your terminal. You can close this tab.`)
  })
  const cancel = () => complete(null)
  try {
    await new Promise<void>((resolve, reject) => {
      callback.once('error', () => reject(problem()))
      callback.listen(0, '127.0.0.1', resolve)
    })
    const address = callback.address()
    if (!address || typeof address === 'string') throw problem()
    host = '127.0.0.1:' + address.port
    const redirect = 'http://' + host + '/callback'
    const { client_id: client } = await json(port, '/oauth/mcp/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ client_name: productName, redirect_uris: [redirect], token_endpoint_auth_method: 'none' }),
    })
    if (typeof client !== 'string' || !/^[!-~]{1,4096}$/.test(client)) throw problem()
    const common = { client_id: client, redirect_uri: redirect, resource: origin + '/mcp' }
    const query = new URLSearchParams({
      ...common, state, scope, response_type: 'code', code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    })
    signal.throwIfAborted()
    signal.addEventListener('abort', cancel, { once: true })
    console.error(`Open this link on this computer within two minutes. Choose Read only.\n${origin}/oauth/mcp/authorize?${query}`)
    const code = await result
    if (!code) throw cancelled()
    return { ...common, grant_type: 'authorization_code', code, code_verifier: verifier }
  } finally {
    signal.removeEventListener('abort', cancel)
    callback.close()
    callback.closeAllConnections()
  }
}

export async function authorize(port: number | undefined, purpose: 'import' | 'linked', signal: AbortSignal) {
  const linked = purpose === 'linked'
  console.error(`${productName} needs read-only access to ${linked ? 'list linked computers, projects and chat titles' : 'list the projects T3 Code knows here'}.`)
  console.error(`T3 Code allows 30 days. ${productName} keeps no token on disk and revokes access ${linked ? 'when it exits' : 'after import'}.`)
  const local = await localPort(port)
  const fields = await approval(local, AbortSignal.any([signal, AbortSignal.timeout(120_000)]))
  if (signal.aborted) throw cancelled()
  // Once sent, finish the exchange so cancellation can still revoke an issued grant.
  const token = await json(local, '/oauth/mcp/token', form(fields)).catch(() => {
    throw new Error('T3 Code sign-in failed. ' + manual)
  })
  const secret = token.access_token
  if (typeof secret !== 'string' || !/^[!-~]{1,8192}$/.test(secret)) throw new Error('Invalid T3 Code sign-in. ' + manual)
  let ended = false
  async function revoke() {
    if (ended) return
    ended = true
    try {
      await send(local, '/oauth/mcp/revoke', form({ token: secret as string, token_type_hint: 'access_token' }))
    } catch { console.error(`Could not revoke ${commandName} access. ${manual}`) }
  }
  if (token.token_type !== 'Bearer' || token.scope !== scope || signal.aborted) {
    await revoke()
    if (signal.aborted) throw cancelled()
    throw new Error('This sign-in did not grant just read access. Sign in again and select Read only.')
  }
  return {
    revoke,
    async mcp(options: Options) {
      if (ended) throw problem()
      return send(local, '/mcp', {
        ...options,
        headers: { ...options.headers, Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + secret },
      }, projectLimit)
    },
  }
}
