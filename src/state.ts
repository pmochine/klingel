export type State = 'needs_input' | 'working' | 'to_review' | 'quiet' | null

/** The most urgent known state wins. One unknown source keeps "quiet" from being claimed. */
export function priority(states: State[]): State {
  for (const state of ['needs_input', 'working', 'to_review'] as const) {
    if (states.includes(state)) return state
  }
  return states.includes(null) ? null : 'quiet'
}
