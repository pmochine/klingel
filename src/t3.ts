import { basename, isAbsolute, normalize } from 'node:path'
import { label, record, type LinkedMachine } from './config.ts'
import { productName, version } from './meta.ts'
import type { Batch } from './ssh.ts'
import { authorize } from './t3-access.ts'
import { parseThreads } from './threads.ts'

export interface KnownProject {
  path: string
  id: string
  modified: number
}

type Tool = 't3_project_list' | 't3_environment_links' | 't3_thread_list'
const invalid = () => new Error('T3 Code returned an incomplete or invalid list.')
const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w:-][\w.:-]{0,255}$/.test(id)

function envelope(text: string, type: string, id: number) {
  const values = type.startsWith('text/event-stream') ? text.split(/\r?\n\r?\n/).map(event =>
    event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n')).filter(Boolean) : [text]
  for (const raw of values) {
    const value: unknown = JSON.parse(raw)
    if (record(value) && value.jsonrpc === '2.0' && value.id === id && record(value.result) && !value.error) return value.result
  }
  throw invalid()
}

export type T3 = Awaited<ReturnType<typeof connectT3>>

// A foreground command owns at most one grant. Import and --start can share it.
export class T3Session {
  private work?: Promise<T3>
  private abort = new AbortController()
  current?: T3

  async login(port: number | undefined, purpose: 'import' | 'linked') {
    this.work ??= connectT3(port, purpose, this.abort.signal)
    this.current = await this.work
    return this.current
  }

  async close() {
    this.abort.abort()
    const access = await this.work?.catch(() => undefined)
    await access?.close()
    this.current = this.work = undefined
    this.abort = new AbortController()
  }
}

/** One public MCP session. The only tools exposed here return lists. */
export async function connectT3(port: number | undefined, purpose: 'import' | 'linked', signal: AbortSignal) {
  const access = await authorize(port, purpose, signal)
  let session: string | undefined
  let protocol: string | undefined
  let sequence = 0
  let closed = false
  function headers() {
    return {
      ...(session && { 'Mcp-Session-Id': session }),
      ...(protocol && { 'Mcp-Protocol-Version': protocol }),
    }
  }
  async function close() {
    if (closed) return
    closed = true
    if (session) await access.mcp({ method: 'DELETE', headers: headers() }).catch(() => {})
    await access.revoke()
  }
  async function rpc(method: string, params: object | undefined, abort: AbortSignal, budget?: { bytes: number }) {
    if (closed || abort.aborted) throw invalid()
    const id = ++sequence
    const notification = method === 'notifications/initialized'
    const response = await access.mcp({
      method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(!notification && { id }) }), signal: abort,
    })
    if (budget && (budget.bytes -= Buffer.byteLength(response.text)) < 0) throw invalid()
    if (response.session && session && session !== response.session) throw invalid()
    session ??= response.session
    return notification ? {} : envelope(response.text, response.type, id)
  }
  try {
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: productName, version },
    }, signal)
    if (typeof init.protocolVersion !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) throw invalid()
    protocol = init.protocolVersion
    await rpc('notifications/initialized', undefined, signal)
  } catch {
    await close()
    throw new Error('T3 Code could not start a read-only MCP session.')
  }

  async function call(name: Tool, args: object, abort: AbortSignal, budget?: { bytes: number }) {
    try {
      const result = await rpc('tools/call', { name, arguments: args }, abort, budget)
      if (result.isError) throw invalid()
      if (record(result.structuredContent)) return result.structuredContent
      const first: unknown = Array.isArray(result.content) && result.content[0]
      if (record(first) && first.type === 'text' && typeof first.text === 'string') {
        const value: unknown = JSON.parse(first.text)
        if (record(value)) return value
      }
    } catch { /* No server output belongs in errors. */ }
    throw invalid()
  }

  async function pages(tool: 't3_project_list' | 't3_thread_list', args: { environmentId?: string, projectId?: string },
    abort: AbortSignal, budget: { bytes: number }, accept: (item: Record<string, unknown>) => void) {
    let cursor = 0
    for (let page = 0; page < 100; page++) {
      const threads = tool === 't3_thread_list'
      const result = await call(tool, {
        ...args, cursor, limit: 100, ...(threads && { includeSubagents: true, excludeLocalSubagents: true }),
      }, abort, budget)
      const rows = threads ? result.threads : result.projects
      if (!Array.isArray(rows) || rows.length > 100 || (threads && result.projectId !== args.projectId)) throw invalid()
      for (const row of rows) {
        if (!record(row)) throw invalid()
        accept(row)
      }
      const next = result.nextCursor
      if (next === null) return
      if (!rows.length || typeof next !== 'number' || !Number.isSafeInteger(next) || next <= cursor) throw invalid()
      cursor = next
    }
    throw invalid()
  }

  async function projects(environmentId?: string) {
    const found: KnownProject[] = []
    const abort = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
    await pages('t3_project_list', { environmentId }, abort, { bytes: 12 * 1024 * 1024 }, row => {
      if (row.deletedAt || row.archivedAt) return
      const path = row.workspaceRoot
      if (!label(path) || !isAbsolute(path) || !label(basename(path)) || path.length > 4096
        || path.split('/').includes('..') || /\p{Bidi_Control}/u.test(path)
        || typeof row.id !== 'string' || !/^[\w:-]{1,256}$/.test(row.id)) throw invalid()
      const modified = typeof row.updatedAt === 'string' ? Date.parse(row.updatedAt) : 0
      found.push({ path: normalize(path).replace(/\/$/, ''), id: row.id, modified: modified || 0 })
    })
    return found
  }

  async function links() {
    const result = await call('t3_environment_links', {}, signal)
    if (!Array.isArray(result.links) || result.links.length > 500) throw invalid()
    return result.links.map((row: unknown) => {
      if (!record(row) || !validId(row.environmentId) || row.environmentId === result.environmentId
        || !label(row.label) || /\p{Bidi_Control}/u.test(row.label) || row.label.length > 256
        || !['reachable', 'unreachable', 'expired'].includes(String(row.status))) throw invalid()
      return { environment: row.environmentId, label: row.label, status: row.status as string }
    })
  }

  // Read only the projects visible in Klingel. T3 limits history reads to two.
  async function read(machine: LinkedMachine, projects: Map<string, string>, cancel: AbortSignal): Promise<Batch> {
    const abort = AbortSignal.any([signal, cancel, AbortSignal.timeout(12_000)])
    const budget = { bytes: 8 * 1024 * 1024 }
    const result: Batch = new Map()
    const queue = projects.entries()
    const environmentId = machine.environment
    async function worker() {
      for (const [path, projectId] of queue) {
        if (abort.aborted || budget.bytes <= 0) break
        const rows: unknown[] = []
        try {
          await pages('t3_thread_list', { environmentId, projectId }, abort, budget, row => {
            if (row.projectId !== projectId || typeof row.threadId !== 'string') throw invalid()
            // Linked peers can return internal Markdown chips. Never interpret
            // that markup. Construct the standard link from the two IDs.
            const link = `https://app.t3.codes/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(row.threadId)}`
            rows.push({ ...row, link })
          })
          result.set(path, parseThreads(rows))
        } catch { result.set(path, 'disconnected') }
      }
    }
    await Promise.all([worker(), worker()])
    return result
  }

  return { close, projects, links, read }
}
