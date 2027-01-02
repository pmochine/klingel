export type State = 'needs_input' | 'failed' | 'working' | 'done' | 'quiet' | null

/** The most urgent known state wins. One unknown source keeps "quiet" from being claimed. */
export function priority(states: State[]): State {
  for (const state of ['needs_input', 'failed', 'working'] as const) {
    if (states.includes(state)) return state
  }
  return states.includes(null) ? null : states.includes('done') ? 'done' : 'quiet'
}
