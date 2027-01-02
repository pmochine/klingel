import { digits, isolate, t } from './i18n.js'

/** @import {Names} from '../src/names.ts' */
/** @typedef {Names['groups'][number]} Group */
/** @typedef {Pick<Group, 'name' | 'id' | 'hidden'> & {machine?: string | null}} Entry */
/** @typedef {{group: string, project?: string, revision: string}} Shortcut */

/**
 * The settings page with the project list for editing.
 * Fetch hidden entries only on demand. The token and edits stay out of storage and history.
 * @param {{
 *   element: (id: string) => HTMLElement,
 *   present: (page: HTMLElement, from: HTMLElement) => void,
 *   dismiss: (page: HTMLElement) => void,
 *   changed: (before: string, after: string, group: boolean) => void,
 * }} ui
 */
export function setupNames({ element, present, dismiss, changed }) {
  const page = element('settings')
  const list = element('name-list')
  const hiddenList = element('hidden-list')
  const status = element('name-status')
  const tabs = { settings: element('tab-settings'), hidden: element('tab-hidden') }
  const form = /** @type {HTMLFormElement} */ (element('edit-form'))
  const field = /** @type {HTMLInputElement} */ (element('edit-name'))
  const target = /** @type {HTMLSelectElement} */ (element('edit-group'))
  const save = /** @type {HTMLButtonElement} */ (element('save-name'))
  const hide = /** @type {HTMLButtonElement} */ (element('hide-entry'))
  const error = element('edit-error')
  /** @type {Names | null} */
  let data = null
  /** @type {{entry: Entry, group?: Group} | null} */
  let editing = null
  /** @type {Set<string>} */
  const open = new Set()
  let request = 0
  let can = false
  /** F2 in the list opens one form. Closing it leads straight back to the list. */
  let direct = false
  let stale = false
  let busy = false

  function controls() {
    save.disabled = hide.disabled = busy || stale
    field.readOnly = busy
    target.disabled = busy
    for (const button of hiddenList.querySelectorAll('button')) button.disabled = busy
  }

  /** @param {Entry} entry */
  function machineName(entry) {
    return entry.machine === null ? t('localMachine') : entry.machine ?? ''
  }

  /** @param {string} key */
  function focus(key) {
    const node = Array.from(page.querySelectorAll('button')).find(button => button.dataset.key === key)
    const next = node ?? tabs.settings
    next.focus({ preventScroll: true })
    next.scrollIntoView({ block: 'nearest' })
  }

  /** @param {'settings' | 'hidden'} name */
  function show(name) {
    for (const key of /** @type {const} */ (['settings', 'hidden'])) {
      tabs[key].setAttribute('aria-pressed', String(key === name))
      element('pane-' + key).hidden = key !== name
    }
  }

  /** @param {string} key @param {string} label @param {string} text */
  function makeButton(key, label, text) {
    const button = document.createElement('button')
    button.type = 'button'
    button.tabIndex = 0
    button.dataset.key = key
    button.setAttribute('aria-label', label)
    button.textContent = text
    return button
  }

  /** @param {Entry} entry */
  function label(entry) {
    const name = isolate(entry.name)
    name.title = entry.name
    if (!machineName(entry)) return [name]
    const machine = isolate(machineName(entry))
    machine.className = 'machine'
    machine.title = machineName(entry)
    return [name, machine]
  }

  /** @param {Entry} entry @param {Group} [group] */
  function edit(entry, group) {
    if (!data || busy) return
    editing = { entry, group }
    field.value = entry.name
    target.replaceChildren()
    for (const item of group ? data.groups : []) {
      if (item.hidden && item.id !== group?.id) continue
      const option = new Option(item.name, item.id)
      option.dir = 'auto'
      target.add(option)
    }
    if (group) target.value = group.id
    error.textContent = ''
    stale = false
    controls()
    draw()
    field.focus({ preventScroll: true })
    field.select()
    form.scrollIntoView({ block: 'nearest' })
  }

  /** @param {Group} group */
  function groupPart(group) {
    const section = document.createElement('section')
    const head = document.createElement('div')
    head.className = 'group-head'
    const projects = group.projects.filter(project => !project.hidden)
    const fold = makeButton('fold-' + group.id, group.name + ', ' + digits(projects.length), '')
    fold.className = 'fold'
    fold.setAttribute('aria-expanded', String(open.has(group.id)))
    const title = document.createElement('span')
    title.className = 'title'
    title.append(...label(group))
    const amount = document.createElement('span')
    amount.className = 'amount'
    amount.textContent = digits(projects.length)
    fold.append(title, amount)
    fold.addEventListener('click', () => {
      if (!open.delete(group.id)) open.add(group.id)
      // A form in a folded group has no place.
      if (editing?.group?.id === group.id) editing = null
      draw()
      focus('fold-' + group.id)
    })
    const change = makeButton('edit-' + group.id, t('editGroup') + ', ' + group.name, t('edit'))
    change.className = 'edit'
    change.addEventListener('click', () => edit(group))
    head.append(fold, change)
    section.append(head)
    if (editing?.entry.id === group.id) section.append(form)
    for (const project of open.has(group.id) ? projects : []) {
      if (editing?.entry.id === project.id) {
        section.append(form)
        continue
      }
      const row = makeButton('edit-' + project.id,
        [t('editProject'), project.name, machineName(project)].filter(Boolean).join(', '), '')
      row.className = 'name-row'
      const word = document.createElement('span')
      word.className = 'edit'
      word.textContent = t('edit')
      row.append(...label(project), word)
      row.addEventListener('click', () => edit(project, group))
      section.append(row)
    }
    return section
  }

  /** Projects of a hidden group come back together with it. */
  function hiddenEntries() {
    /** @type {{entry: Entry, detail: string}[]} */
    const entries = []
    for (const group of data?.groups ?? []) {
      if (group.hidden) entries.push({ entry: group, detail: t('group') })
      else for (const project of group.projects) if (project.hidden) entries.push({ entry: project, detail: group.name })
    }
    return entries
  }

  function draw() {
    const entries = hiddenEntries()
    element('hidden-count').textContent = data ? digits(entries.length) : ''
    // Park the form before its place in the list goes away.
    form.hidden = !editing
    page.append(form)
    element('edit-label').textContent = t(editing?.group ? 'projectName' : 'groupName')
    field.placeholder = t('folderName')
    element('group-field').hidden = !editing?.group
    list.replaceChildren(...(data?.groups ?? []).filter(group => !group.hidden).map(groupPart))
    hiddenList.replaceChildren(...entries.map(({ entry, detail }) => {
      const row = document.createElement('div')
      row.className = 'hidden-row'
      const text = document.createElement('div')
      const where = document.createElement('small')
      where.append(isolate(detail))
      text.append(...label(entry), where)
      const button = makeButton('show-' + entry.id, t('show') + ', ' + entry.name, t('show'))
      button.className = 'outline'
      button.addEventListener('click', () => void restore(entry))
      row.append(text, button)
      return row
    }))
    if (data && !entries.length) {
      const note = document.createElement('p')
      note.className = 'note'
      note.textContent = t('noHidden')
      hiddenList.append(note)
    }
  }

  async function fetchNames() {
    const response = await fetch('/api/names', { cache: 'no-store', signal: AbortSignal.timeout(5_000) })
    if (!response.ok) throw new Error('Unavailable')
    return /** @type {Promise<Names>} */ (response.json())
  }

  async function load() {
    const ticket = ++request
    status.textContent = t('loading')
    try {
      const next = await fetchNames()
      if (ticket !== request) return
      data = next
      status.textContent = ''
      const first = data.groups.find(group => !group.hidden)
      if (!open.size && first) open.add(first.id)
      draw()
    } catch {
      if (ticket === request) status.textContent = t('loadNamesFailed')
    }
  }

  /**
   * Send one change. Returns the key of an error message if it fails.
   * @param {Entry} entry @param {Record<string, string | boolean>} patch
   */
  async function send(entry, patch) {
    if (!data) return 'saveFailed'
    busy = true
    controls()
    try {
      const response = await fetch('/api/names', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Edit-Token': data.token },
        body: JSON.stringify({ revision: data.revision, id: entry.id, ...patch }),
        signal: AbortSignal.timeout(5_000),
      })
      if (response.ok) return /** @type {Names & {savedId: string}} */ (await response.json())
      if (response.status === 409 || response.status === 403) return 'namesChanged'
      if (response.status === 422) return 'groupConflict'
      return response.status === 400 || response.status === 413 ? 'badName' : 'saveFailed'
    } catch {
      return 'saveFailed'
    } finally {
      busy = false
      controls()
    }
  }

  /** @param {Record<string, string | boolean>} patch */
  async function submit(patch) {
    if (!editing || !data || busy || stale) return
    const source = editing
    const previous = data
    const { entry, group } = source
    error.textContent = ''
    const next = await send(entry, patch)
    if (typeof next === 'string') {
      if (editing !== source) return
      stale = next === 'namesChanged'
      error.textContent = t(next)
      controls()
      return
    }
    const saved = group
      ? next.groups.flatMap(item => item.projects).find(item => item.id === next.savedId)
      : next.groups.find(item => item.id === next.savedId)
    changed(entry.name, saved?.name ?? entry.name, !group)
    if (data !== previous) return
    data = next
    if (editing === source) {
      if (direct) return dismiss(page)
      editing = null
    }
    if (typeof patch.groupId === 'string') open.add(patch.groupId)
    draw()
    if (patch.hidden) tabs.hidden.focus()
    else focus('edit-' + next.savedId)
  }

  /** @param {Entry} entry */
  async function restore(entry) {
    if (!data || busy) return
    const previous = data
    const keys = hiddenEntries().map(item => item.entry.id)
    status.textContent = ''
    const next = await send(entry, { hidden: false })
    if (data !== previous) return
    if (typeof next === 'string') {
      if (next === 'namesChanged') await load()
      status.textContent = t(next)
      return
    }
    data = next
    changed(entry.name, entry.name, false)
    draw()
    const left = hiddenEntries().map(item => item.entry.id)
    const near = left[Math.min(keys.indexOf(entry.id), left.length - 1)]
    if (near) focus('show-' + near)
    else tabs.hidden.focus()
  }

  function cancel() {
    if (!editing || busy) return
    const { id } = editing.entry
    if (direct) return dismiss(page)
    editing = null
    draw()
    focus('edit-' + id)
    if (stale) void load()
  }

  function clear() {
    request++
    data = editing = null
    direct = stale = false
    open.clear()
    field.value = ''
    target.replaceChildren()
    status.textContent = ''
    draw()
  }

  /** @param {HTMLElement} from @param {'settings' | 'hidden'} [tab] */
  function start(from, tab = 'settings') {
    show(tab)
    present(page, from)
    element('back').focus({ preventScroll: true })
    if (can) void load()
  }

  /** @param {HTMLElement} from @param {Shortcut} shortcut */
  async function editFromList(from, shortcut) {
    const ticket = ++request
    const next = await fetchNames().catch(() => null)
    if (ticket !== request || document.activeElement !== from || !page.hidden || document.querySelector('dialog[open]')) return
    const group = next?.groups.find(item => item.name === shortcut.group)
    const project = group?.projects.find(item => item.viewId === shortcut.project)
    if (!next || !group || next.revision !== shortcut.revision || (shortcut.project && !project)) return start(from)
    data = next
    direct = true
    open.add(group.id)
    show('settings')
    present(page, from)
    if (shortcut.project && project) edit(project, group)
    else edit(group)
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    if (!editing) return
    const { entry, group } = editing
    const patch = {
      ...(field.value !== entry.name && { name: field.value }),
      ...(group && target.value !== group.id && { groupId: target.value }),
    }
    if (!Object.keys(patch).length) return cancel()
    if (field.value.length > 120) {
      error.textContent = t('badName')
      field.focus()
      return
    }
    void submit(patch)
  })
  hide.addEventListener('click', () => void submit({ hidden: true }))
  element('cancel-edit').addEventListener('click', cancel)
  element('back').addEventListener('click', () => dismiss(page))
  tabs.settings.addEventListener('click', () => show('settings'))
  tabs.hidden.addEventListener('click', () => show('hidden'))
  field.addEventListener('input', () => { if (!stale) error.textContent = '' })
  // The focus can be outside the page, for example after a click on empty space.
  document.addEventListener('keydown', event => {
    if (page.hidden || event.key !== 'Escape' || event.isComposing) return
    event.preventDefault()
    if (editing) cancel()
    else dismiss(page)
  })

  /** @param {boolean} allowed @param {boolean} invented */
  function access(allowed, invented) {
    element('demo-edits').hidden = !invented
    if (allowed === can) return
    can = allowed
    element('manage').hidden = tabs.hidden.hidden = !allowed
    if (page.hidden) return
    if (allowed) return void load()
    clear()
    show('settings')
  }
  tabs.hidden.hidden = true
  return { start, editFromList, access, draw, closed: clear }
}
