// Invented conversations for the demo. No real chat is ever shown here.

/** @type {Record<string, [string, string][]>} */
const scripts = {
  needs_input: [
    ['you', 'Please finish this, and ask me if anything is unclear.'],
    ['agent', 'Most of it is done. There is one decision I cannot make for you.'],
    ['agent', 'Should I keep the current behaviour as the default, or switch to the new one?'],
  ],
  working: [
    ['you', 'Go ahead. Keep the change small.'],
    ['agent', 'Reading the code first. I will run the tests after each step.'],
    ['agent', 'Working on it …'],
  ],
  to_review: [
    ['you', 'Can you take this on?'],
    ['agent', 'Done. Three files changed and the tests pass. Please have a look before I merge.'],
  ],
  quiet: [
    ['you', 'That looks good, thank you.'],
    ['agent', 'Glad it works. I will wait here.'],
  ],
}

/**
 * @param {HTMLDialogElement} dialog
 * @param {string} project
 * @param {{ title: string, state: string | null } | undefined} thread
 */
export function showDemoChat(dialog, project, thread) {
  const title = dialog.querySelector('#demo-title')
  const messages = dialog.querySelector('#messages')
  if (!title || !messages) return
  title.textContent = thread ? project + ': ' + thread.title : project + ': new chat'
  const lines = thread ? scripts[thread.state ?? 'quiet'] ?? [] : [['agent', 'A new chat in this project. What should we do?']]
  messages.replaceChildren(...lines.map(([who, text]) => {
    const message = document.createElement('p')
    message.className = 'message ' + who
    const name = document.createElement('strong')
    name.textContent = who === 'you' ? 'You' : 'Agent'
    message.append(name, text ?? '')
    return message
  }))
  dialog.showModal()
}
