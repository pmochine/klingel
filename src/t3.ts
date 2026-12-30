import { basename, isAbsolute, normalize } from 'node:path'
import { aborted } from 'node:util'
import { label, record, type LinkedMachine } from './config.ts'
import { productName, version } from './meta.ts'
import { batchTimeout, projectLimit, SourceError } from './run.ts'
import type { Batch } from './ssh.ts'
import { authorize, TransportError } from './t3-access.ts'
import { parseThreads } from './threads.ts'

export interface KnownProject {
  path: string
  id: string
  modified: number
}

interface Budget {
  bytes: number
  batch?: { bytes: number }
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
    this.work ??= connectT3(port, purpose, this.abort.signal, () => { this.current = undefined }).catch(error => {
      this.work = undefined
      throw error
    })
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
async function connectT3(port: number | undefined, purpose: 'import' | 'linked', signal: AbortSignal, expired: () => void) {
  const access = await authorize(port, purpose, signal)
  let session: string | undefined
  let protocol: string | undefined
  let sequence = 0
  let closed = false
  let approval = false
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
  async function rpc(method: string, params: object | undefined, abort: AbortSignal, budget?: Budget) {
    if (closed || abort.aborted) throw invalid()
    const id = ++sequence
    const notification = method === 'notifications/initialized'
    const sent = session
    const response = await access.mcp({
      method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(!notification && { id }) }), signal: abort,
    })
    if (budget) {
      const size = Buffer.byteLength(response.text)
      if (budget.batch && (budget.batch.bytes -= size) < 0) throw invalid()
      if ((budget.bytes -= size) < 0) throw invalid()
    }
    if (response.session && sent && sent !== response.session) throw invalid()
    if (method === 'initialize') session = response.session
    return notification ? {} : envelope(response.text, response.type, id)
  }
  async function initialize() {
    session = protocol = undefined
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: productName, version },
    }, signal)
    if (typeof init.protocolVersion !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) throw invalid()
    protocol = init.protocolVersion
    await rpc('notifications/initialized', undefined, signal)
  }
  let ready = initialize()
  try {
    await ready
  } catch {
    await close()
    throw new Error('T3 Code could not start a read-only MCP session.')
  }

  let retry = false
  function restore() {
    retry = false
    ready = initialize().catch(error => { retry = true; throw error })
  }

  async function call(name: Tool, args: object, abort: AbortSignal, budget?: Budget) {
    const invoke = () => rpc('tools/call', { name, arguments: args }, abort, budget)
    const previous = ready
    try {
      await previous
      if (approval) throw invalid()
      const result = await invoke().catch(async error => {
        if (abort.aborted || !record(error) || error.status !== 404) throw error
        // A restart forgets the MCP session. Concurrent calls share one new
        // handshake with the existing grant and each retry a read only once.
        if (ready === previous) restore()
        await ready
        if (approval) throw invalid()
        return invoke()
      })
      if (result.isError) throw new TransportError()
      if (record(result.structuredContent)) return result.structuredContent
      const first: unknown = Array.isArray(result.content) && result.content[0]
      if (record(first) && first.type === 'text' && typeof first.text === 'string') {
        const value: unknown = JSON.parse(first.text)
        if (record(value)) return value
      }
    } catch (error) {
      if (record(error) && (error.status === 401 || error.status === 403 || error.status === 404)) {
        approval = true
        expired()
      }
      if (approval) throw new SourceError('approval')
      if (name === 't3_thread_list' && (retry || error instanceof TransportError)) throw new SourceError('disconnected')
    }
    throw invalid()
  }

  async function pages(tool: 't3_project_list' | 't3_thread_list', args: { environmentId?: string, projectId?: string },
    abort: AbortSignal, budget: Budget, accept: (item: Record<string, unknown>) => void) {
    let cursor = 0
    for (let page = 0; page < 100; page++) {
      const threads = tool === 't3_thread_list'
      const result = await call(tool, {
        ...args, cursor, limit: 100, ...(threads && { includeSubagents: true, excludeLocalSubagents: true }),
      }, abort, budget)
      const rows = threads ? result.threads : result.projects
      if (!Array.isArray(rows) || rows.length > 100 || (threads && result.projectId !== args.projectId)) throw invalid()
      for (const row of rows) accept(record(row) ? row : {})
      const next = result.nextCursor
      if (next === null) return
      if (!rows.length || typeof next !== 'number' || !Number.isSafeInteger(next) || next <= cursor) throw invalid()
      cursor = next
    }
    throw invalid()
  }

  async function projects(environmentId?: string) {
    const found: KnownProject[] = []
    let skipped = 0
    const abort = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
    await pages('t3_project_list', { environmentId }, abort, { bytes: 12 * 1024 * 1024 }, row => {
      if (row.deletedAt || row.archivedAt) return
      const path = row.workspaceRoot
      if (!label(path) || !isAbsolute(path) || !label(basename(normalize(path))) || path.length > 4096
        || path.split('/').includes('..') || typeof row.id !== 'string' || !/^[\w:-]{1,256}$/.test(row.id)) {
        skipped++
        return
      }
      const modified = typeof row.updatedAt === 'string' ? Date.parse(row.updatedAt) : 0
      found.push({ path: normalize(path).replace(/\/$/, ''), id: row.id, modified: modified || 0 })
    })
    if (skipped) console.error(`Skipped ${skipped} ${skipped === 1 ? 'project' : 'projects'} with an unsupported path or ID.`)
    if (skipped && !found.length) throw new Error('No supported projects in the T3 Code list.')
    return found
  }

  async function links() {
    const result = await call('t3_environment_links', {}, signal)
    if (!Array.isArray(result.links) || result.links.length > 500) throw invalid()
    const links = result.links.flatMap((row: unknown) => {
      if (!record(row) || !validId(row.environmentId) || row.environmentId === result.environmentId
        || typeof row.label !== 'string' || typeof row.status !== 'string'
        || !['reachable', 'unreachable', 'expired'].includes(row.status)) return []
      const name = row.label.replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, ' ').trim() || 'Linked'
      return [{ environment: row.environmentId, label: name, status: row.status }]
    })
    const skipped = result.links.length - links.length
    if (skipped) console.error(`Skipped ${skipped} linked ${skipped === 1 ? 'computer' : 'computers'} with unsupported details.`)
    return links
  }

  // Read only the projects visible in Klingel. T3 limits history reads to two.
  async function read(machine: LinkedMachine, projects: Map<string, string>, cancel: AbortSignal): Promise<Batch> {
    const abort = AbortSignal.any([signal, cancel, AbortSignal.timeout(batchTimeout)])
    if (retry && !approval && !abort.aborted && projects.size) restore()
    const batch = { bytes: 8 * 1024 * 1024 }
    const result: Batch = new Map()
    const queue = projects.entries()
    const environmentId = machine.environment
    async function worker() {
      for (const [path, projectId] of queue) {
        if (abort.aborted || approval || batch.bytes <= 0) break
        const rows: unknown[] = []
        try {
          await pages('t3_thread_list', { environmentId, projectId }, abort, { bytes: projectLimit, batch }, row => {
            if (row.projectId !== projectId || typeof row.threadId !== 'string') throw invalid()
            // Linked peers can return internal Markdown chips. Never interpret
            // that markup. Construct the standard link from the two IDs.
            const link = `https://app.t3.codes/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(row.threadId)}`
            rows.push({ ...row, link })
          })
          if (!abort.aborted) result.set(path, parseThreads(rows))
        } catch (error) {
          if (abort.aborted || batch.bytes <= 0) break
          result.set(path, error instanceof SourceError ? error.problem : 'unreachable')
        }
      }
    }
    // A shared reinitialization may still be useful for other machines after
    // this batch expires. Do not extend its budget to wait for the handshake.
    const reading = Promise.all([worker(), worker()])
    await Promise.race([reading, aborted(abort, reading)])
    if (approval) for (const path of projects.keys()) result.set(path, 'approval')
    else if (abort.aborted) {
      // Only the two reads in flight can have used the whole batch.
      const waiting = [...projects.keys()].filter(path => !result.has(path)).slice(0, 2)
      if (result.size) result.timedOut = waiting
      else for (const path of waiting) result.set(path, 'unreachable')
    }
    return result
  }

  return { close, projects, links, read }
}
