import { isolate, t } from './i18n.js'

// Invented conversations only. The project name and the chat title stay as supplied.
/** @typedef {keyof typeof import('./locales/en.json')} Key */
/** @type {Record<string, [Key, Key][]>} */
const scripts = {
  needs_input: [['you', 'discount'], ['assistant', 'saleItems']],
  working: [['you', 'take'], ['assistant', 'busy']],
  to_review: [['you', 'take'], ['assistant', 'review']],
  quiet: [['you', 'thanks'], ['assistant', 'wait']],
  new: [['assistant', 'start']],
}

/**
 * @param {HTMLDialogElement} dialog
 * @param {string} project
 * @param {{ title: string, state: string | null } | undefined} thread
 */
export function fillDemoChat(dialog, project, thread) {
  const title = dialog.querySelector('#demo-title')
  const messages = dialog.querySelector('#messages')
  if (!title || !messages) return
  title.replaceChildren(isolate(project), ' · ', isolate(thread ? thread.title : t('newTitle')))
  const lines = scripts[thread ? thread.state ?? 'quiet' : 'new'] ?? []
  messages.replaceChildren(...lines.map(([who, key]) => {
    const message = document.createElement('p')
    message.className = 'message ' + who
    const name = document.createElement('strong')
    name.textContent = t(who)
    message.append(name, t(key))
    return message
  }))
}
