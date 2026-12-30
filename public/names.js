import { isolate, t } from './i18n.js'

/** @import {Names} from '../src/names.ts' */
/** @typedef {Names['groups'][number]} Group */
/** @typedef {Pick<Group, 'name' | 'id' | 'hidden'> & {machine?: string | null}} Entry */
/** @typedef {{group: string, project?: string, revision: string}} Shortcut */

/**
 * Fetch hidden entries only on demand. The token and edits stay out of storage and history.
 * @param {{
 *   element: (id: string) => HTMLElement,
 *   present: (dialog: HTMLDialogElement, from: HTMLElement) => void,
 *   dismiss: (dialog: HTMLDialogElement) => void,
 *   changed: (before: string, after: string, group: boolean) => void,
 *   product: string,
 * }} ui
 */
export function setupNames({ element, present, dismiss, changed, product }) {
  const manager = /** @type {HTMLDialogElement} */ (element('names'))
  const list = element('name-list')
  const status = element('name-status')
  const find = /** @type {HTMLInputElement} */ (element('find-name'))
  const editor = /** @type {HTMLDialogElement} */ (element('editor'))
  const field = /** @type {HTMLInputElement} */ (element('edit-name'))
  const target = /** @type {HTMLSelectElement} */ (element('edit-group'))
  const visible = /** @type {HTMLInputElement} */ (element('edit-visible'))
  const save = /** @type {HTMLButtonElement} */ (element('save-name'))
  const error = element('edit-error')
  const pencil = element('manage').querySelector('svg')
  /** @type {Names | null} */
  let data = null
  /** @type {{from: HTMLElement, entry: Entry, group?: Group} | null} */
  let editing = null
  let request = 0
  let stale = false

  /** @param {boolean} busy */
  function saving(busy) {
    save.disabled = busy || stale
    field.readOnly = busy
    target.disabled = busy
    visible.disabled = busy
  }

  function hint() {
    element('hidden-parent').hidden = !data?.groups.some(group => group.id === target.value && group.hidden)
  }

  /** @param {Entry} entry */
  function machineName(entry) {
    return entry.machine === null ? t('localMachine') : entry.machine ?? ''
  }

  /** @param {HTMLElement} from @param {Entry} entry @param {Group} [group] */
  function edit(from, entry, group) {
    if (!data) return
    editing = { from, entry, group }
    element('edit-title').textContent = t(group ? 'editProject' : 'editGroup')
    if (machineName(entry)) element('edit-title').append(' · ', isolate(machineName(entry)))
    element('name-scope').textContent = t('nameScope', { product })
    field.value = entry.name
    visible.checked = !entry.hidden
    element('group-field').hidden = !group
    target.replaceChildren()
    if (group) {
      for (const item of data.groups) {
        const option = new Option(item.name, item.id)
        option.dir = 'auto'
        target.add(option)
      }
      target.value = group.id
    }
    hint()
    error.textContent = ''
    stale = false
    saving(false)
    present(editor, from)
    field.select()
  }

  /** @param {Entry} entry @param {Group} [group] */
  function row(entry, group) {
    const button = document.createElement('button')
    button.type = 'button'
    button.tabIndex = 0
    button.className = 'name-row ' + (group ? 'project-name' : 'group-name')
    button.dataset.key = 'edit-' + entry.id
    button.setAttribute('aria-haspopup', 'dialog')
    button.title = t(group ? 'editProject' : 'editGroup') + ', ' + entry.name
    button.append(isolate(entry.name))
    if (machineName(entry)) {
      const machine = isolate(machineName(entry))
      machine.className = 'machine'
      machine.title = machineName(entry)
      button.append(machine)
    }
    if (entry.hidden || group?.hidden) {
      button.dataset.hidden = 'true'
      const label = document.createElement('small')
      label.textContent = t('hidden')
      button.append(label)
    }
    if (pencil) button.append(pencil.cloneNode(true))
    button.addEventListener('click', () => edit(button, entry, group))
    return button
  }

  function draw() {
    if (!data) return
    /** @param {string} value */
    const lower = value => value.normalize('NFC').toLocaleLowerCase(document.documentElement.lang)
    const query = lower(find.value.trim())
    const sections = []
    for (const group of data.groups) {
      const match = lower(group.name).includes(query)
      const projects = group.projects.filter(item => match || lower(item.name).includes(query) || lower(machineName(item)).includes(query))
      if (!match && !projects.length) continue
      const section = document.createElement('section')
      section.append(row(group), ...projects.map(project => row(project, group)))
      sections.push(section)
    }
    list.replaceChildren(...sections)
    status.textContent = sections.length ? '' : t(query ? 'noMatches' : 'noProjects')
  }

  /** @param {HTMLElement} from @param {boolean} demo @param {Shortcut} [shortcut] */
  async function open(from, demo, shortcut) {
    const ticket = ++request
    find.value = ''
    element('demo-edits').hidden = !demo
    status.textContent = t('loading')
    if (!shortcut) present(manager, from)
    try {
      const response = await fetch('/api/names', { cache: 'no-store', signal: AbortSignal.timeout(5_000) })
      if (!response.ok) throw new Error('Unavailable')
      /** @type {Names} */
      const next = await response.json()
      if (ticket !== request) return
      if (shortcut) {
        if (document.activeElement !== from || document.querySelector('dialog[open]')) return
        const group = next.groups.find(item => item.name === shortcut.group)
        if (group && next.revision === shortcut.revision) {
          data = next
          if (!shortcut.project) return edit(from, group)
          const project = group.projects.find(item => item.viewId === shortcut.project)
          if (project) return edit(from, project, group)
        }
        present(manager, from)
      }
      data = next
      draw()
    } catch {
      if (ticket !== request) return
      if (shortcut && document.activeElement === from) present(manager, from)
      status.textContent = t('loadNamesFailed')
    }
  }

  element('edit-form').addEventListener('submit', async event => {
    event.preventDefault()
    if (!editing || !data || save.disabled) return
    const source = editing
    const { entry, group, from } = source
    const patch = {
      ...(field.value !== entry.name && { name: field.value }),
      ...(group && target.value !== group.id && { groupId: target.value }),
      ...(visible.checked === entry.hidden && { hidden: !visible.checked }),
    }
    if (!Object.keys(patch).length) return dismiss(editor)
    if (patch.name && patch.name.length > 120) {
      error.textContent = t('badName')
      field.focus()
      return
    }
    const previous = data
    saving(true)
    error.textContent = ''
    try {
      const response = await fetch('/api/names', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Edit-Token': data.token },
        body: JSON.stringify({ revision: data.revision, id: entry.id, ...patch }),
        signal: AbortSignal.timeout(5_000),
      })
      if (!response.ok) {
        if (editing !== source) return
        if (response.status === 409 || response.status === 403) {
          stale = true
          error.textContent = t('namesChanged')
        } else if (response.status === 422) error.textContent = t('groupConflict')
        else if (response.status === 400 || response.status === 413) error.textContent = t('badName')
        else error.textContent = t('saveFailed')
        return
      }
      /** @type {Names & {savedId: string}} */
      const next = await response.json()
      const saved = group
        ? next.groups.flatMap(item => item.projects).find(item => item.id === next.savedId)
        : next.groups.find(item => item.id === next.savedId)
      changed(entry.name, saved?.name ?? entry.name, !group)
      if (data === previous && manager.open && (editing === source || !editor.open)) {
        data = next
        from.dataset.key = 'edit-' + next.savedId
        find.value = ''
        draw()
        status.textContent = t('saved')
      }
      if (editing === source && editor.open) dismiss(editor)
    } catch {
      if (editing === source) error.textContent = t('saveFailed')
    } finally {
      if (editing === source && error.textContent) saving(false)
    }
  })

  find.addEventListener('input', draw)
  target.addEventListener('change', hint)
  field.addEventListener('input', () => { if (!stale) error.textContent = '' })
  function clear() {
    request++
    data = null
    list.replaceChildren()
    find.value = ''
  }
  // Native close events arrive later and can otherwise erase an edit opened by the next key.
  /** @param {HTMLDialogElement} modal */
  function closed(modal) {
    if (modal === manager) clear()
    if (modal !== editor) return
    editing = null
    field.value = ''
    target.replaceChildren()
    if (!manager.open) clear()
    else if (stale) {
      clear()
      void open(element('manage'), !element('demo-edits').hidden)
    }
  }

  /** @param {boolean} allowed */
  function access(allowed) {
    element('manage-choice').hidden = !allowed
    if (allowed) return
    clear()
    if (manager.open) dismiss(manager)
    else if (editor.open) dismiss(editor)
  }
  return { open, access, closed }
}
