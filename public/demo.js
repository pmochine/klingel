import { isolate, t } from './i18n.js'

// Invented conversations only. The project name and the chat title stay as supplied.
/** @type {Record<string, [string, keyof typeof import('./locales/en.json')][]>} */
const scripts = {
  needs_input: [['you', 'finish'], ['agent', 'decision'], ['agent', 'keep']],
  working: [['you', 'small'], ['agent', 'read'], ['agent', 'busy']],
  to_review: [['you', 'take'], ['agent', 'review']],
  quiet: [['you', 'thanks'], ['agent', 'wait']],
  new: [['agent', 'start']],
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
  title.replaceChildren(isolate(project), ': ', isolate(thread ? thread.title || t('untitled') : t('newTitle')))
  const lines = scripts[thread ? thread.state ?? 'quiet' : 'new'] ?? []
  messages.replaceChildren(...lines.map(([who, key]) => {
    const message = document.createElement('p')
    message.className = 'message ' + who
    const name = document.createElement('strong')
    name.textContent = t(who === 'you' ? 'you' : 'agent')
    message.append(name, t(key))
    return message
  }))
  dialog.showModal()
}
