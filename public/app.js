import { fillDemoChat } from './demo.js'
import { counted, digits, isolate, lastSeen, setupLanguage, t, timestamp } from './i18n.js'
import { draftLink, threadLink } from './links.js'
import { setupNames } from './names.js'

/** @import {Snapshot} from '../src/live.ts' */
/** @import {ProjectView} from '../src/overview.ts' */
/** @import {State} from '../src/state.ts' */
/** @import {Thread} from '../src/threads.ts' */

/** @param {string} id */
function element(id) {
  const node = document.getElementById(id)
  if (!node) throw new Error('Missing element')
  return node
}

const search = /** @type {HTMLInputElement} */ (element('search'))
const dialog = /** @type {HTMLDialogElement} */ (element('chooser'))
const demoDialog = /** @type {HTMLDialogElement} */ (element('demo-chat'))
const product = document.querySelector('h1')?.textContent ?? ''
const approvalHint = () => t('approvalHint', { command: '\u2066' + document.body.dataset.command + ' --port 0\u2069' })
const groups = element('groups')
const notice = element('notice')
const retry = /** @type {HTMLButtonElement} */ (element('retry'))
const reset = element('reset')
const restore = element('manage-empty')
// WebKit on macOS can skip controls without an explicit tab stop.
for (const control of document.querySelectorAll('button, select')) control.setAttribute('tabindex', '0')

function makeButton() {
  const button = document.createElement('button')
  button.type = 'button'
  button.tabIndex = 0
  return button
}

const phone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const mac = navigator.platform.startsWith('Mac') && !phone
// From a home screen app only t3code links are sure to open T3 Code and not a browser.
const app = mac || phone
// Only the page on the machine itself can open windows. Elsewhere there are links.
const local = ['127.0.0.1', 'localhost'].includes(location.hostname)
const embedded = document.documentElement.classList.contains('embedded')
const desktop = 't3code://app'
const storageKey = 'unfolded'
const unfolded = new Set()
/** Groups folded during a search. */
const temporary = new Set()
try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
  if (Array.isArray(saved)) for (const name of saved) unfolded.add(name)
} catch { /* With blocked storage the choice lasts until the next load. */ }

/** @type {Snapshot | null} */
let data = null
/** The chat that T3 Code shows next to the sidebar. */
let here = ''
let selected = ''
let received = ''
let disconnected = false
let denied = false
/** When someone asked for another try, until T3 Code has answered. */
let retrying = 0

/** @param {State} state */
function stateName(state) {
  return t(state ?? 'unknown')
}

/** @param {string} style @param {string} text */
function span(style, text) {
  const node = document.createElement('span')
  node.className = style
  node.textContent = text
  return node
}

/** @param {string} style @param {string} text */
function nameSpan(style, text) {
  const node = span(style, '')
  node.append(isolate(text))
  node.title = node.textContent
  return node
}

function plus() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', 'M5 12h14M12 5v14')
  svg.append(path)
  return svg
}

const marks = {
  needs_input: 'M6.100 6.300a1.950 1.950 0 1 1 2.900 1.700c-.6.350-1 .7-1 1.300M8 11.600v.01',
  failed: 'M8 4.500v4.200M8 11.400v.01',
  working: '',
  done: 'm4.900 8.300 2.100 2.100 4.200-4.600',
}

/** @param {keyof typeof marks} state */
function mark(state) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
  for (const [name, value] of Object.entries({ cx: 8, cy: 8, r: state === 'working' ? 6 : 7 })) circle.setAttribute(name, String(value))
  svg.append(circle)
  if (marks[state]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', marks[state])
    svg.append(path)
  }
  return svg
}

/** @param {State} state @returns {state is keyof typeof marks} */
function active(state) {
  return !!state && state !== 'quiet'
}

/**
 * A single slow read is no news. Warn only when the list could really be wrong.
 * @param {ProjectView} project
 */
function outdated({ t3 }) {
  return t3.status === 'unavailable' || (t3.status === 'stale' && !!t3.asOf && Date.now() - Date.parse(t3.asOf) > 120_000)
}

/** @param {ProjectView} project */
function readable(project) {
  return project.machine || offline(project) || !outdated(project)
}

/** If most reads fail, the cause is T3 Code and not a single project. */
function silent() {
  const projects = data?.groups.flatMap(group => group.projects).filter(project => !project.machine && !offline(project)) ?? []
  return projects.filter(outdated).length * 2 > projects.length
}

/** @param {ProjectView} project */
function onScreen(project) {
  return !!here && project.threads.some(thread => thread.id === here)
}

/** @param {State} state @param {string} [text] */
function stateLabel(state, text = stateName(state)) {
  const label = span('state', '')
  if (active(state)) label.append(mark(state))
  label.append(text)
  return label
}

let toastTimer = 0
/** @param {string} project @param {boolean} [failed] */
function showToast(project, failed = false) {
  const toast = element('toast')
  window.clearTimeout(toastTimer)
  const message = t(failed ? 'openFailed' : 'opening', { project: '{project}', app: 'T3 Code' })
  const [before, after] = message.split('{project}')
  toast.replaceChildren(before ?? '', isolate(project), after ?? '')
  toast.dataset.failed = String(failed)
  toastTimer = window.setTimeout(() => { toast.textContent = '' }, failed ? 7_000 : 2_500)
}

/** @param {HTMLElement} from @param {ProjectView} project @param {Thread} [thread] */
function demoChat(from, project, thread) {
  fillDemoChat(demoDialog, project.name, thread)
  present(demoDialog, from)
}

const opening = new Set()
/** @param {HTMLElement} from @param {ProjectView} project */
async function openProject(from, project) {
  if (data?.demo) return demoChat(from, project)
  if (byLink(project) && !opensHere(project)) return
  const key = 'new-' + project.id
  if (opening.has(key)) return
  opening.add(key)
  const source = layers.at(-1)
  showToast(project.name)
  try {
    const response = await fetch('/api/open', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: project.id }),
    })
    if (response.status === 409) return unavailable(from, project)
    if (!response.ok) throw new Error('Not opened')
    if (source?.modal === dialog && source === layers.at(-1)) dismiss(dialog)
  } catch {
    showToast(project.name, true)
  } finally {
    opening.delete(key)
  }
}

/**
 * The sidebar cannot create a blank chat itself, but this computer can ask T3 Code to open the folder.
 * @param {ProjectView} project
 */
function opensHere(project) {
  return embedded && !project.machine && !data?.linksOnly
}

/** @param {ProjectView} project */
function offline(project) {
  return project.t3.problem === 'disconnected' || project.t3.problem === 'approval'
}

/** @param {HTMLElement} from @param {ProjectView} project */
function unavailable(from, project) {
  element('toast').textContent = ''
  if (dialog.open && selected !== project.id) return
  selected = project.id
  showChats({ ...project, t3: { ...project.t3, problem: 'disconnected' } })
  present(dialog, from)
  void refresh()
}

/** @param {ProjectView} project */
async function connected(project) {
  const result = await fetch('/api/connected/' + project.id, { signal: AbortSignal.timeout(3000) })
  if (!result.ok) throw new Error('Unavailable')
  return (await result.json()).connected === true
}

/** Chats opened here. The next read of T3 Code can still call them done. */
const seen = new Map()

/** @param {string} id @param {string | null} updatedAt */
function clearDone(id, updatedAt) {
  for (const project of data?.groups.flatMap(group => group.projects) ?? []) {
    for (const thread of project.threads) {
      if (thread.id === id && thread.state === 'done' && thread.updatedAt === updatedAt) thread.state = 'quiet'
    }
    if (project.state === 'done' && !project.threads.some(thread => thread.state === 'done')) project.state = 'quiet'
  }
}

/** @param {string} id */
function visited(id) {
  here = id
  const thread = data?.groups.flatMap(group => group.projects).flatMap(project => project.threads).find(item => item.id === id)
  if (thread?.state === 'done') {
    seen.set(id, thread.updatedAt)
    clearDone(id, thread.updatedAt)
  }
  if (data) render()
}

/** @param {HTMLAnchorElement} link @param {ProjectView} project */
function guard(link, project) {
  if (project.machine && !embedded) return
  // The drive may have disappeared since the last refresh.
  link.addEventListener('click', async event => {
    event.preventDefault()
    if (opening.has(project.id)) return
    opening.add(project.id)
    try {
      const online = project.machine || await connected(project)
      if (!link.isConnected || link.closest('dialog:not([open])')) return
      if (!online) return unavailable(link, project)
      if (!embedded) return location.assign(link.href)
      // Only IDs cross the frame boundary. Never send titles, paths or prompts.
      const target = new URL(link.href)
      if (target.host === 'threads') {
        const [, environment = '', thread = ''] = target.pathname.split('/')
        const id = decodeURIComponent(thread)
        parent.postMessage({ type: 'thread', environment: decodeURIComponent(environment), id }, desktop)
        visited(id)
      } else if (opensHere(project)) {
        return void openProject(link, project)
      } else {
        parent.postMessage({ type: 'project', environment: target.searchParams.get('environmentId'), id: target.searchParams.get('projectId') }, desktop)
      }
      if (dialog.open) dismiss(dialog)
    } catch {
      showToast(project.name, true)
    } finally {
      opening.delete(project.id)
    }
  })
}

/** @param {ProjectView} project */
function byLink(project) {
  return embedded || !!project.machine || !!data?.linksOnly
}

/** @param {ProjectView} project */
function machineName(project) {
  return project.machine ?? (data?.machines ? t('localMachine') : '')
}

/** @param {ProjectView} project */
function identity(project) {
  const name = nameSpan('name', project.name)
  const machine = machineName(project)
  if (!machine) return name
  const label = span('identity', '')
  const info = span('machine-label', '')
  info.append(nameSpan('machine', machine))
  const { status, problem, asOf } = project.t3
  if (project.machine && (problem === 'missing' || status === 'stale')) {
    const issue = span('machine-issue', t(problem === 'missing' ? 'remoteMissing' : 'remoteOld'))
    if (asOf) issue.title = t('listFrom', { time: lastSeen(asOf) })
    info.append(' · ', issue)
  }
  label.append(name, info)
  return label
}

/** @param {ProjectView} project */
function phoneLink(project) {
  const base = draftLink(project.draft)
  return base ? base + '&title=' + encodeURIComponent(project.name) : 't3code://new'
}

/** @param {ProjectView} project */
function rowLink(project) {
  if (data?.demo || offline(project)) return null
  const thread = project.threads[0]
  if (project.threads.length === 1 && thread) return threadLink(thread.link, thread.id, app || byLink(project))
  if (byLink(project)) return project.threads.length ? null : draftLink(project.draft)
  return !project.threads.length && !mac && (!local || phone) ? phoneLink(project) : null
}

/** @param {ProjectView} project */
function newChat(project) {
  const link = byLink(project) && draftLink(project.draft)
  const button = link ? document.createElement('a') : makeButton()
  button.className = 'quick'
  button.dataset.key = 'new-' + project.id
  button.title = t('newChat')
  button.setAttribute('aria-label', [button.title, project.name, machineName(project)].filter(Boolean).join(', '))
  button.append(plus())
  if (button instanceof HTMLAnchorElement && link) {
    button.href = link
    guard(button, project)
    button.tabIndex = 0
  } else button.addEventListener('click', () => void openProject(button, project))
  return button
}

/** @param {HTMLElement} from @param {ProjectView} project */
function choose(from, project) {
  selected = project.id
  showChats(project)
  present(dialog, from)
}

/** @param {ProjectView} project */
function projectRow(project) {
  const only = project.threads.length === 1 ? project.threads[0] : undefined
  const href = rowLink(project)
  const row = href ? document.createElement('a') : makeButton()
  row.className = 'row'
  row.dataset.key = project.id
  if (data?.canEdit) row.setAttribute('aria-keyshortcuts', 'F2')
  row.dataset.state = project.state ?? 'unknown'
  const direct = !offline(project) && local && !byLink(project) && !data?.demo && !project.threads.length
  if (row instanceof HTMLAnchorElement && href) {
    row.href = href
    guard(row, project)
    row.tabIndex = 0
  } else if (data?.demo && project.threads.length < 2) {
    row.addEventListener('click', () => demoChat(row, project, only))
  } else if (direct) {
    row.title = t('newChat')
    row.addEventListener('click', () => void openProject(row, project))
  } else {
    row.setAttribute('aria-haspopup', 'dialog')
    row.addEventListener('click', async () => {
      choose(row, project)
      if (!project.machine && offline(project) && await connected(project).catch(() => false)) {
        if (loading) changedDuringRefresh = true
        else void refresh()
      }
    })
  }
  const name = identity(project)
  const primary = span('primary', '')
  primary.append(name)
  if (project.threads.length > 1) {
    const count = span('count', digits(project.threads.length))
    count.setAttribute('aria-label', counted('chats', project.threads.length))
    primary.append(count)
  }
  if (onScreen(project)) row.setAttribute('aria-current', 'true')
  const unreadable = !readable(project) && !silent()
  if (unreadable) row.dataset.state = 'unreadable'
  const label = offline(project) ? stateLabel(null, t('notConnected')) : unreadable ? stateLabel(null, t('unreadable')) : stateLabel(project.state)
  if (unreadable) label.title = project.t3.asOf ? t('listFrom', { time: lastSeen(project.t3.asOf) }) : t('noDataYet')
  row.append(primary, label, timestamp(project.updatedAt))
  const item = document.createElement('div')
  item.className = 'item'
  item.append(row)
  if (!offline(project) && (local || data?.demo) && (!byLink(project) || draftLink(project.draft))) {
    if (project.threads.length) {
      const actions = span('actions', '')
      actions.append(newChat(project))
      item.append(actions)
    }
  }
  return item
}

/**
 * A chat: a link into T3 Code, or in the demo a button that shows an invented conversation.
 * @param {ProjectView} project @param {Thread} thread
 */
function chatElement(project, thread) {
  if (data?.demo) {
    const button = makeButton()
    button.addEventListener('click', () => demoChat(button, project, thread))
    return { node: button, open: true }
  }
  const href = !offline(project) && threadLink(thread.link, thread.id, app || byLink(project))
  if (!href) return { node: document.createElement('div'), open: false }
  const link = document.createElement('a')
  link.href = href
  guard(link, project)
  link.tabIndex = 0
  return { node: link, open: true }
}

/** @param {ProjectView} project */
function showChats(project) {
  element('project').replaceChildren(isolate(project.name))
  if (machineName(project)) element('project').append(' · ', isolate(machineName(project)))
  const chats = element('chats')
  chats.replaceChildren()
  /** @param {string} text */
  function note(text) {
    const paragraph = document.createElement('p')
    paragraph.textContent = text
    chats.append(paragraph)
  }
  const missing = project.machine && project.t3.problem === 'missing'
  if (missing) note(t('remotePathHint'))
  else if (project.t3.problem === 'approval') note(approvalHint())
  else if (offline(project)) note(t('reconnect'))
  if (!missing && !offline(project) && outdated(project)) note(t('notResponding', { source: 'T3 Code' }))
  if (project.t3.asOf && outdated(project)) note(t('listFrom', { time: lastSeen(project.t3.asOf) }))
  if (project.t3.status === 'pending') note(t('asking'))
  if (!offline(project) && !project.threads.length && project.t3.status === 'ok') note(t('noChat'))
  for (const thread of project.threads) {
    const { node: chat, open } = chatElement(project, thread)
    chat.className = 'chat'
    chat.dataset.key = 'chat-' + project.id + '-' + thread.id
    chat.dataset.state = thread.state ?? 'unknown'
    chat.append(nameSpan('title', thread.title),
      open ? stateLabel(thread.state) : stateLabel(null, t(offline(project) ? 'remoteOld' : 'badLink')), timestamp(thread.updatedAt))
    chats.append(chat)
  }
  if (offline(project) || missing) return
  if (byLink(project)) {
    if (draftLink(project.draft)) {
      const link = newChat(project)
      link.className = 'choice'
      link.dataset.key = 'dialog-' + link.dataset.key
      link.append(link.title)
      chats.append(link)
    } else if (!project.threads.length && project.t3.asOf) note(t('noDraft'))
    if (!embedded) note(t('environmentHint'))
  } else if (local || data?.demo) {
    const actions = document.createElement('div')
    actions.className = 'choices'
    const button = newChat(project)
    button.className = 'choice'
    button.dataset.key = 'dialog-' + button.dataset.key
    button.append(button.title)
    actions.append(button)
    chats.append(actions)
  } else if (!mac) {
    const link = document.createElement('a')
    link.className = 'choice'
    link.href = phoneLink(project)
    guard(link, project)
    link.tabIndex = 0
    link.dataset.key = 'new-' + project.id
    link.append(plus(), t('newChat'))
    chats.append(link)
  }
}

function remember() {
  try { localStorage.setItem(storageKey, JSON.stringify([...unfolded])) } catch { /* Only in this tab. */ }
}

/**
 * A folded group still shows the projects where something happens and the one on screen.
 * Order and place never change.
 * @param {string} name @param {ProjectView[]} projects @param {boolean} filtered
 */
function groupSection(name, projects, filtered) {
  const open = filtered ? !temporary.has(name) : unfolded.has(name)
  const section = document.createElement('section')
  const heading = document.createElement('h2')
  const button = makeButton()
  button.className = 'fold'
  button.dataset.key = 'group-' + name
  button.setAttribute('aria-expanded', String(open))
  if (data?.canEdit) button.setAttribute('aria-keyshortcuts', 'F2')
  const amount = span('amount', digits(projects.length))
  amount.setAttribute('aria-hidden', 'true')
  button.append(nameSpan('title', name), amount, span('hidden', counted('projects', projects.length)))
  button.addEventListener('click', () => {
    if (open === filtered) (filtered ? temporary : unfolded).add(name)
    else (filtered ? temporary : unfolded).delete(name)
    if (!filtered) remember()
    render()
  })
  heading.append(button)
  section.append(heading, ...projects.filter(project => open || active(project.state) || onScreen(project) || (!readable(project) && !silent())).map(projectRow))
  if (open && !projects.length) section.append(span('vacant', t('noProjects')))
  return section
}

/**
 * A red title says what is wrong. The text below says how old the list is or what to do.
 * @param {ProjectView[]} projects
 */
function showNotice(projects) {
  const notes = []
  let title = ''
  const localProjects = projects.filter(project => !project.machine && !offline(project))
  const notFound = localProjects.some(p => p.t3.problem === 'missing')
  const asking = retrying > 0 && !disconnected
  if (disconnected) {
    title = received ? t('notResponding', { source: product }) : phone ? t('offline') : t('stopped', { product })
    if (received) notes.push(t('listFrom', { time: lastSeen(received) }))
  } else if (silent() && !notFound) {
    title = t('notResponding', { source: 'T3' })
    const old = localProjects.filter(outdated).map(p => p.t3.asOf ?? '').filter(Boolean).sort()[0]
    notes.push(asking ? t('asking') : old ? t('listFrom', { time: lastSeen(old) }) : t('noDataYet'))
  }
  if (data?.configError) notes.push(t('invalidConfig'))
  if (projects.some(p => p.t3.problem === 'approval')) notes.push(approvalHint())
  if (projects.some(p => p.machine && p.t3.problem === 'missing')) notes.push(t('remotePathHint'))
  if (notFound) notes.push(t('missing'))
  if (!title && !notes.length && data?.refreshing && projects.some(p => p.t3.status === 'pending')) notes.push(t('updating'))
  for (const [id, text] of [['notice-title', title], ['notice-text', notes.join(' · ')]]) {
    const node = element(id ?? '')
    if (node.textContent !== text) node.textContent = text ?? ''
  }
  // Without any data, the empty list has its own button.
  retry.hidden = !title || !data
  retry.disabled = asking
  notice.hidden = !title && !notes.length
}

/** @param {string} key */
function restoreFocus(key) {
  /** @param {string | undefined} key */
  const find = key => Array.from(document.querySelectorAll('[data-key]')).find(el => el instanceof HTMLElement && el.dataset.key === key)
  // A quiet project leaves a folded group. Its group keeps the focus.
  const group = data?.groups.find(group => group.projects.some(project => key === project.id || key === 'new-' + project.id))
  const target = find(key) ?? (group && find('group-' + group.name))
  if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  else search.focus({ preventScroll: true })
}

/** @param {string} text */
function searchText(text) {
  return text.normalize('NFC').toLocaleLowerCase(document.documentElement.lang)
}

function render() {
  const focused = document.activeElement
  const key = focused instanceof HTMLElement && focused.dataset.key
  const projects = data?.groups.flatMap(group => group.projects) ?? []
  showNotice(projects)
  element('environment-hint').hidden = embedded || !(data?.linksOnly || projects.some(project => project.machine))
  names.access(data?.canEdit === true, data?.demo === true)
  if (!data) {
    if (dialog.open) dismiss(dialog)
    element('chats').replaceChildren()
    element('project').textContent = ''
    groups.replaceChildren()
    element('total').textContent = ''
    element('empty').hidden = false
    element('setup').hidden = true
    restore.hidden = true
    element('message').textContent = t(denied ? 'denied' : 'noDataYet')
    reset.hidden = false
    reset.textContent = t('retry')
    return
  }
  // A failed chat stopped before its work was done, so it needs a look, too.
  const required = projects.filter(project => project.state === 'needs_input' || project.state === 'failed').length
  const query = searchText(search.value.trim())
  const matches = !query ? data.groups : data.groups.map(group => {
    if (searchText(group.name).includes(query)) return group
    return { name: group.name, projects: group.projects.filter(p =>
      searchText(p.name).includes(query) || searchText(machineName(p)).includes(query)) }
  })
  const filtered = !!query
  element('total').textContent = counted('projects', projects.length)
  element('badge').hidden = !data.demo
  document.title = required ? '(' + digits(required) + ') ' + product : product
  if (embedded) parent.postMessage({ type: 'waiting', count: disconnected ? 0 : required }, desktop)
  const sections = []
  for (const group of matches) {
    if (group.projects.length || !filtered) sections.push(groupSection(group.name, group.projects, filtered))
  }
  groups.replaceChildren(...sections)
  const canRestore = !filtered && !projects.length && data.canEdit && !data.setup
  restore.hidden = !canRestore
  element('empty').hidden = sections.length > 0 && !canRestore
  element('message').textContent = t(filtered ? 'noMatches' : canRestore ? 'allHidden' : 'setup')
  element('setup').hidden = filtered || !data.setup
  element('command').textContent = data.setup ?? ''
  reset.hidden = !filtered
  reset.textContent = t('showAll')
  if (dialog.open) {
    const project = projects.find(p => p.id === selected)
    if (project) showChats(project)
    else dismiss(dialog)
  }
  // In T3 Code the person may already type in the chat next to this list.
  if (key && !focused.isConnected && (!embedded || document.hasFocus())) restoreFocus(key)
}

const settingsButton = element('settings-button')
const names = setupNames({ element, present, dismiss, changed })
settingsButton.addEventListener('click', () => names.start(settingsButton))
restore.addEventListener('click', () => names.start(restore, 'hidden'))
retry.addEventListener('click', () => {
  retrying = Date.now()
  render()
  void refresh()
})
search.addEventListener('input', () => { temporary.clear(); if (data) render() })
reset.addEventListener('click', () => {
  if (!data) return void refresh()
  search.value = ''
  render()
  search.focus()
})

/**
 * Leave Enter to the native summary, button or link.
 * @param {string} key @param {HTMLElement} from
 */
function navigationTarget(key, from) {
  if (/^[1-9]$/.test(key)) return groups.querySelectorAll('.fold')[Number(key) - 1]
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return
  const rows = Array.from(groups.querySelectorAll('.fold, .row'))
  const current = from.closest('.item')?.querySelector('.row') ?? from
  const index = rows.indexOf(current)
  if (index < 0) return key === 'ArrowDown' ? rows[0] : rows.at(-1)
  return rows[index + (key === 'ArrowDown' ? 1 : -1)] ?? current
}

if (embedded) addEventListener('message', event => {
  if (event.source !== parent || event.origin !== desktop || event.data?.type !== 'here' || typeof event.data.id !== 'string') return
  visited(event.data.id)
})
// Keys pressed in the frame never reach T3 Code, so pass the sidebar shortcut on.
if (embedded) addEventListener('keydown', event => {
  if (event.code !== 'KeyK' || !event.metaKey || !event.altKey || event.ctrlKey || event.shiftKey || event.repeat) return
  event.preventDefault()
  event.stopPropagation()
  parent.postMessage({ type: 'toggle' }, desktop)
}, true)

document.addEventListener('keydown', event => {
  if (layers.length || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
  const from = document.activeElement
  if (!(from instanceof HTMLElement) || from.isContentEditable || from.matches('input, textarea, select')) return
  if (event.key === 'F2' && data?.editRevision && from.matches('[aria-keyshortcuts="F2"]')) {
    event.preventDefault()
    const key = from.dataset.key
    for (const group of data.groups) {
      const project = group.projects.find(item => item.id === key)
      if (project || key === 'group-' + group.name) {
        void names.editFromList(from, { revision: data.editRevision, group: group.name, project: project?.id })
        break
      }
    }
  }
  if (event.key === '/') {
    event.preventDefault()
    search.focus()
    search.select()
  }
  const target = navigationTarget(event.key, from)
  if (target instanceof HTMLElement) {
    event.preventDefault()
    target.focus()
  }
})
// The settings page and the dialogs. Remember only their number in browser history. No names, titles or IDs.
/** @type {{modal: HTMLElement, from: HTMLElement}[]} */
const layers = []
let goingBack = false
let returnedByBack = false
/** Where the list was before the settings page took its place. */
let scroll = 0
// A reload starts with a fresh list, even when it replaced an open dialog.
if (history.state?.dialogs) history.replaceState(null, '')

/** @param {HTMLElement} modal @param {HTMLElement} from */
function present(modal, from) {
  if (goingBack || layers.some(layer => layer.modal === modal)) return
  if (modal instanceof HTMLDialogElement) modal.showModal()
  else {
    scroll = scrollY
    modal.hidden = false
    scrollTo(0, 0)
  }
  layers.push({ modal, from })
  if (!embedded) history.pushState({ dialogs: layers.length }, '')
}

/** @param {HTMLElement} modal */
function dismiss(modal) {
  const index = layers.findIndex(layer => layer.modal === modal)
  if (index < 0 || goingBack) return
  if (embedded) return closeLayers(index)
  goingBack = true
  history.go(index - layers.length)
}

window.addEventListener('popstate', event => {
  // A fast tap on the same row after browser Back can still have a click count of two.
  returnedByBack = !goingBack
  goingBack = false
  closeLayers(event.state?.dialogs ?? 0)
})

/** @param {number} depth */
function closeLayers(depth) {
  for (const { modal, from } of layers.splice(depth).reverse()) {
    if (modal instanceof HTMLDialogElement) modal.close()
    else {
      modal.hidden = true
      names.closed()
      scrollTo(0, scroll)
    }
    if (modal === dialog) selected = ''
    // A refresh may have replaced the button that opened the dialog.
    if (from === restore && restore.hidden) settingsButton.focus({ preventScroll: true })
    else if (from.isConnected) from.focus({ preventScroll: true })
    else if (from.dataset.key) restoreFocus(from.dataset.key)
  }
}

// The second half of a double click can land on the newly opened dialog or its backdrop.
document.addEventListener('click', event => {
  const fresh = returnedByBack
  returnedByBack = false
  if (!fresh && event.detail > 1 && event.target instanceof Element
    && (event.target.closest('button, a') || event.target.matches('dialog'))) {
    event.preventDefault()
    event.stopPropagation()
  }
}, true)
for (const modal of document.querySelectorAll('dialog')) {
  modal.querySelector('.close')?.addEventListener('click', () => dismiss(modal))
  modal.addEventListener('cancel', event => {
    event.preventDefault()
    dismiss(modal)
  })
  modal.addEventListener('click', event => {
    if (event.target !== modal) return
    const box = modal.getBoundingClientRect()
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dismiss(modal)
  })
}

/** @type {AbortController | null} */
let loading = null
let timer = 0
let nextCycle = 0
let changedDuringRefresh = false

/** @param {string} before @param {string} after @param {boolean} group */
function changed(before, after, group) {
  const query = searchText(search.value.trim())
  if (query && searchText(before).includes(query) && !searchText(after).includes(query)) search.value = after
  if (group && before !== after) {
    if (temporary.delete(before)) temporary.add(after)
    if (unfolded.delete(before)) {
      unfolded.add(after)
      remember()
    }
    for (const { from } of layers) {
      if (from.dataset.key === 'group-' + before) from.dataset.key = 'group-' + after
    }
  }
  if (loading) {
    changedDuringRefresh = true
    loading.abort()
  } else void refresh()
}

async function refresh() {
  window.clearTimeout(timer)
  if (document.hidden || loading) return
  if (!data?.refreshing) nextCycle = Date.now() + 15_000
  const request = new AbortController()
  loading = request
  const timeout = window.setTimeout(() => request.abort(), 5_000)
  try {
    const response = await fetch('/api/projects', { signal: request.signal, cache: 'no-store' })
    if (response.status === 403) {
      data = null
      denied = true
      disconnected = false
      received = ''
      search.value = ''
      return
    }
    if (!response.ok) throw new Error('Request failed')
    const next = await response.json()
    if (request.signal.aborted) return
    if (next.version !== 1 || !Array.isArray(next.groups)) throw new Error('Unknown format')
    data = next
    for (const [id, updatedAt] of seen) clearDone(id, updatedAt)
    denied = false
    received = new Date().toISOString()
    disconnected = false
    // The server asks T3 Code again within 15 seconds and then needs a moment for all projects.
    if (!silent() || Date.now() - retrying > 30_000) retrying = 0
  } catch {
    if (document.hidden) return
    retrying = 0
    disconnected = true
  } finally {
    window.clearTimeout(timeout)
    loading = null
    if (changedDuringRefresh) {
      changedDuringRefresh = false
      void refresh()
    } else if (!document.hidden) {
      render()
      const wait = data?.refreshing || retrying ? 1_500 : Math.max(1_500, nextCycle - Date.now())
      timer = window.setTimeout(refresh, disconnected ? 15_000 : wait)
    }
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    window.clearTimeout(timer)
    loading?.abort()
  } else void refresh()
})
await setupLanguage(() => {
  render()
  names.draw()
})
if (embedded) parent.postMessage({ type: 'ready' }, desktop)
void refresh()
