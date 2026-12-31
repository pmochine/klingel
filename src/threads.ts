import { threadLink } from '../public/links.js'
import { record } from './config.ts'
import { listThreads } from './run.ts'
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
  // A failed chat stopped before its work was done, so it needs a look too.
  if (waiting === true || status === 'failed') return 'needs_input'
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

export async function readThreads(path: string) {
  return parseThreads(await listThreads(path))
}
