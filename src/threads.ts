import { threadLink } from '../public/links.js'
import { record } from './config.ts'
import { listThreads, showThread } from './run.ts'
import { priority, type State } from './state.ts'

export interface Thread {
  id: string
  title: string
  link: string | null
  state: State
  updatedAt: string | null
}

export interface ThreadList {
  threads: Thread[]
  updatedAt: string | null
  state: State
  /** T3 environment and project, known once the project has had a chat. */
  environment: string | null
  project: string | null
}

function threadState(status: string, waiting: unknown): State {
  if (waiting === true) return 'needs_input'
  if (status === 'failed') return 'failed'
  if (['preparing', 'queued', 'starting', 'running', 'waiting'].includes(status)) return 'working'
  if (['idle', 'completed', 'cancelled', 'interrupted', 'rolled_back'].includes(status)) return 'quiet'
  return null
}

export function parseThreads(value: unknown): ThreadList {
  if (!Array.isArray(value)) throw new Error('Invalid T3 list')
  const threads: Thread[] = []
  let latest: string | null = null
  let environment: string | null = null
  let project: string | null = null
  for (const item of value) {
    if (!record(item) || typeof item.threadId !== 'string' || !item.threadId
      || item.threadId.length > 512 || /[\p{Cc}\p{Bidi_Control}]/u.test(item.threadId)
      || typeof item.title !== 'string' || item.title.length > 8192 || typeof item.status !== 'string'
      || typeof item.settled !== 'boolean' || typeof item.snoozed !== 'boolean'
      || (item.waitingForInput !== undefined && typeof item.waitingForInput !== 'boolean')) {
      throw new Error('Invalid T3 entry')
    }
    environment ??= threadLink(item.link, item.threadId)?.split('/')[4] ?? null
    if (!project && typeof item.projectId === 'string' && /^[\w:-]{1,256}$/.test(item.projectId)) project = item.projectId
    if (item.archivedAt || item.movedTo || item.relationshipToParent === 'subagent') continue
    const timestamp = typeof item.updatedAt === 'string' ? Date.parse(item.updatedAt) : NaN
    const updatedAt = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null
    if (updatedAt && (!latest || updatedAt > latest)) latest = updatedAt
    if (item.settled || item.snoozed) continue
    // A partial list could omit the only chat waiting for an answer.
    if (threads.length >= 1000) throw new Error('Too many open T3 chats')
    threads.push({
      id: item.threadId,
      // Titles also reach the terminal, so control characters must not survive.
      title: item.title.replace(/[\p{Cc}\p{Bidi_Control}]+/gu, ' '),
      link: threadLink(item.link, item.threadId),
      state: threadState(item.status, item.waitingForInput),
      updatedAt,
    })
  }
  return { threads, updatedAt: latest, state: priority(threads.map(thread => thread.state)), environment, project }
}

/** A finished chat that nobody looked at since. T3 Code calls it Done. */
export function markDone(list: ThreadList, unseen: ReadonlySet<string>) {
  for (const thread of list.threads) if (thread.state === 'quiet' && unseen.has(thread.id)) thread.state = 'done'
  list.state = priority(list.threads.map(thread => thread.state))
  return list
}

const helperLimit = 4
const helperPatience = 30_000

/**
 * T3 reports a chat as "waiting" while its subagents work, even if one of them has a question.
 * Only the number of open requests is read. An unreadable helper makes the state unknown.
 */
export async function helperState(task: unknown, show = showThread, now = Date.now()): Promise<State> {
  const id = record(task) && task.childThreadId
  if (typeof id !== 'string' || !/^\w[\w:%.-]{0,511}$/.test(id)) return null
  const reply = await show(id).catch(() => null)
  const thread = record(reply) && reply.thread
  if (!record(thread) || thread.threadId !== id || typeof thread.pendingRequestCount !== 'number') return null
  if (!thread.pendingRequestCount) return 'working'
  // The main chat can still answer a fresh request itself.
  const since = typeof thread.updatedAt === 'string' ? Date.parse(thread.updatedAt) : NaN
  return now - since < helperPatience ? 'working' : 'needs_input'
}

export async function readThreads(path: string, show = showThread, list = listThreads) {
  const rows = await list(path)
  const result = parseThreads(rows)
  let left = helperLimit
  for (const thread of result.threads) {
    const row = (rows as Record<string, unknown>[]).find(item => item.threadId === thread.id)
    if (thread.state !== 'working' || row?.status !== 'waiting' || !Array.isArray(row.pendingBackgroundTasks)) continue
    const helpers = row.pendingBackgroundTasks.filter(task => record(task) && task.childThreadId)
    const checked = helpers.slice(0, left)
    left -= checked.length
    const states = await Promise.all(checked.map(task => helperState(task, show)))
    if (states.includes('needs_input')) thread.state = 'needs_input'
    else if (checked.length < helpers.length || states.includes(null)) thread.state = null
  }
  result.state = priority(result.threads.map(thread => thread.state))
  return result
}
