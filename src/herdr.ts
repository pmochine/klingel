import { isAbsolute } from 'node:path'
import { record, type Project } from './config.ts'
import { projectPath } from './paths.ts'
import { listSession } from './run.ts'
import { priority, type State } from './state.ts'

export interface Workspace {
  id: string
  label: string | null
  paths: string[]
  state: State
}

function agentState(status: unknown): State {
  switch (status) {
    case 'blocked': return 'needs_input'
    case 'working': return 'working'
    case 'done': return 'to_review'
    case 'idle': return 'quiet'
    default: return null
  }
}

function rows(response: unknown, key: 'workspaces' | 'panes'): unknown[] {
  if (record(response) && record(response.result) && Array.isArray(response.result[key])) {
    return response.result[key]
  }
  throw new Error('Invalid herdr list')
}

export function parseSession(workspaces: unknown, panes: unknown): Workspace[] {
  const byId = new Map<string, { paths: Set<string>, states: State[] }>()
  for (const pane of rows(panes, 'panes')) {
    if (!record(pane) || typeof pane.workspace_id !== 'string') throw new Error('Invalid pane')
    const data = byId.get(pane.workspace_id) ?? { paths: new Set<string>(), states: [] }
    if (typeof pane.cwd === 'string' && isAbsolute(pane.cwd)) data.paths.add(projectPath(pane.cwd))
    // A shell without an agent reports "unknown". Nobody works there, so it is quiet.
    const shell = pane.agent_status === 'unknown' && !pane.agent
    data.states.push(shell ? 'quiet' : agentState(pane.agent_status))
    byId.set(pane.workspace_id, data)
  }

  return rows(workspaces, 'workspaces').map(row => {
    if (!record(row) || typeof row.workspace_id !== 'string') throw new Error('Invalid workspace')
    const data = byId.get(row.workspace_id)
    const state = agentState(row.agent_status)
    const states = data?.states ?? []
    return {
      id: row.workspace_id,
      label: typeof row.label === 'string' ? row.label.trim() || null : null,
      paths: [...(data?.paths ?? [])],
      state: state === null && states.length ? priority(states) : priority([state, ...states]),
    }
  })
}

export async function readSession(name: string) {
  return parseSession(...await listSession(name))
}

export function matches(project: Project, workspace: Workspace) {
  if (project.workspace && project.workspace !== workspace.id && project.workspace !== workspace.label) return false
  return workspace.paths.some(path => path === project.path || (project.workspace && path.startsWith(project.path + '/')))
}
