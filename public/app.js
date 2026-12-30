import { showDemoChat } from './demo.js'
import { threadLink } from './links.js'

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
const filter = /** @type {HTMLButtonElement} */ (element('attention'))
const dialog = /** @type {HTMLDialogElement} */ (element('chooser'))
const demoDialog = /** @type {HTMLDialogElement} */ (element('demo-chat'))
const settings = /** @type {HTMLDialogElement} */ (element('settings'))
const product = document.querySelector('h1')?.textContent ?? ''
const groups = element('groups')
const notice = element('notice')
const reset = element('reset')
const phone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const mac = navigator.platform.startsWith('Mac') && !phone
// From a home screen app only t3code links are sure to open T3 Code and not a browser.
const app = mac || phone
// Only the page on the machine itself can open windows. Elsewhere there are links.
const local = ['127.0.0.1', 'localhost'].includes(location.hostname)
const localDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const storageKey = 'folded'
const viewKey = 'view'
const narrow = matchMedia('(max-width: 44rem)')
const collapsed = new Set()
const temporary = new Set()
try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
  if (Array.isArray(saved)) for (const name of saved) collapsed.add(name)
} catch { /* With blocked storage the choice lasts until the next load. */ }

/** @type {'waiting' | 'all'} */
let view = 'waiting'
/** @type {string | null} */
let opened = null
try { if (localStorage.getItem(viewKey) === 'all') view = 'all' } catch { /* Then the start view applies. */ }

/** @type {Snapshot | null} */
let data = null
let needsOnly = false
let selected = ''
let received = ''
let disconnected = false
let denied = false

/** @param {string | null} iso */
function age(iso) {
  if (!iso) return ''
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return minutes + ' min'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' h'
  const days = Math.floor(minutes / 1440)
  if (days < 14) return days === 1 ? '1 day' : days + ' days'
  if (days < 60) return Math.floor(days / 7) + ' wk'
  if (days < 365) return Math.floor(days / 30) + ' mo'
  return Math.floor(days / 365) + ' y'
}

/** @param {string} iso */
function lastSeen(iso) {
  const elapsed = age(iso)
  return elapsed === 'now' ? 'Data from just now' : 'Data from ' + elapsed + ' ago'
}

/** @param {State} state */
function stateName(state) {
  switch (state) {
    case 'needs_input': return 'needs you'
    case 'working': return 'working'
    case 'to_review': return 'to review'
    case 'quiet': return 'quiet'
    default: return 'unknown'
  }
}

/** @param {string} style @param {string} text */
function span(style, text) {
  const node = document.createElement('span')
  node.className = style
  node.textContent = text
  return node
}

/** @param {string | null} date */
function timestamp(date) {
  const time = document.createElement('time')
  time.textContent = age(date)
  if (date) {
    time.dateTime = date
    time.title = localDate.format(new Date(date))
  } else {
    time.setAttribute('aria-label', 'No time')
  }
  return time
}

const icons = {
  plus: 'M5 12h14M12 5v14',
  terminal: 'm7 9 3 3-3 3M13 15h4M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z',
}

/** @param {keyof typeof icons} name */
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', icons[name])
  svg.append(path)
  return svg
}

let toastTimer = 0
/** @param {string} text @param {boolean} [failed] */
function showToast(text, failed = false) {
  const toast = element('toast')
  window.clearTimeout(toastTimer)
  toast.textContent = text
  toast.dataset.failed = String(failed)
  toastTimer = window.setTimeout(() => { toast.textContent = '' }, failed ? 7_000 : 2_500)
}

/** @param {ProjectView} project @param {'t3' | 'herdr'} place */
async function openProject(project, place) {
  if (data?.demo) return showDemoChat(demoDialog, project.name, undefined)
  const name = place === 't3' ? 'T3 Code' : 'herdr'
  showToast('Opening ' + project.name + ' in ' + name + ' …')
  try {
    const response = await fetch('/api/open', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: project.id, target: place }),
    })
    if (!response.ok) throw new Error('Not opened')
    if (dialog.open) dialog.close()
  } catch {
    showToast('Could not open ' + project.name + ' in ' + name + '. Is it running?', true)
  }
}

/** @param {ProjectView} project */
function phoneLink(project) {
  return project.draft ? project.draft + '&title=' + encodeURIComponent(project.name) : 't3code://new'
}

/** @param {ProjectView} project */
function rowLink(project) {
  if (data?.demo) return null
  if (project.opens === 'herdr' && local) return null
  const thread = project.threads[0]
  if (project.threads.length === 1 && thread) return threadLink(thread.link, thread.id, app)
  return !project.threads.length && !mac && project.opens === 't3' ? phoneLink(project) : null
}

/** @param {ProjectView} project @param {'t3' | 'herdr'} place */
function quickAction(project, place) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'quick'
  button.dataset.key = place + '-' + project.id
  button.title = place === 't3' ? 'New chat in T3 Code' : 'Open in herdr'
  button.setAttribute('aria-label', button.title + ', ' + project.name)
  button.append(icon(place === 't3' ? 'plus' : 'terminal'))
  button.addEventListener('click', () => void openProject(project, place))
  return button
}

/** @param {ProjectView} project */
function projectRow(project) {
  const only = project.threads.length === 1 ? project.threads[0] : undefined
  const href = rowLink(project)
  const row = href ? document.createElement('a') : document.createElement('button')
  row.className = 'row'
  row.dataset.key = project.id
  row.dataset.state = project.state ?? 'unknown'
  const direct = local && !data?.demo && (project.opens === 'herdr' || !project.threads.length)
  if (row instanceof HTMLAnchorElement && href) {
    row.href = href
    row.tabIndex = 0
  } else if (data?.demo && project.threads.length < 2) {
    row.addEventListener('click', () => showDemoChat(demoDialog, project.name, only))
  } else if (direct) {
    row.title = project.opens === 'herdr' ? 'Open in herdr' : 'New chat in T3 Code'
    row.addEventListener('click', () => void openProject(project, project.opens))
  } else {
    row.setAttribute('aria-haspopup', 'dialog')
    row.addEventListener('click', () => {
      selected = project.id
      showChats(project)
      dialog.showModal()
    })
  }
  const name = span('name', project.name)
  name.title = project.name
  const primary = span('primary', '')
  primary.append(span('dot', ''), name)
  if (project.threads.length > 1) {
    const count = span('count', String(project.threads.length))
    count.setAttribute('aria-label', project.threads.length + ' chats')
    primary.append(count)
  }
  const issues = [project.t3, project.herdr].filter(source => source?.status === 'stale' || source?.status === 'unavailable')
  if (issues.length) {
    const warning = span('warning', '!')
    warning.title = 'Data incomplete or old'
    warning.setAttribute('aria-label', warning.title)
    primary.append(warning)
  }
  row.append(primary, span('state', stateName(project.state)), timestamp(project.updatedAt))
  const item = document.createElement('div')
  item.className = 'item'
  item.append(row)
  if (local || data?.demo) {
    const actions = span('actions', '')
    if (project.opens === 't3' && project.threads.length) actions.append(quickAction(project, 't3'))
    if (project.opens === 't3' && project.inHerdr && !data?.demo) actions.append(quickAction(project, 'herdr'))
    if (actions.childElementCount) item.append(actions)
  }
  return item
}

/**
 * A chat: a link into T3 Code, or in the demo a button that shows an invented conversation.
 * @param {ProjectView} project @param {Thread} thread
 */
function chatElement(project, thread) {
  if (data?.demo) {
    const button = document.createElement('button')
    button.type = 'button'
    button.addEventListener('click', () => showDemoChat(demoDialog, project.name, thread))
    return { node: button, open: true }
  }
  const href = threadLink(thread.link, thread.id, app)
  if (!href) return { node: document.createElement('div'), open: false }
  const link = document.createElement('a')
  link.href = href
  link.tabIndex = 0
  return { node: link, open: true }
}

/** @param {ProjectView} project */
function showChats(project) {
  element('project').textContent = project.name
  const chats = element('chats')
  chats.replaceChildren()
  /** @param {string} text */
  function note(text) {
    const paragraph = document.createElement('p')
    paragraph.textContent = text
    chats.append(paragraph)
  }
  if (project.t3.status === 'stale' && project.t3.asOf) note('T3 is not current. ' + lastSeen(project.t3.asOf) + '.')
  if (project.t3.status === 'unavailable') note('T3 Code is not reachable.')
  if (project.t3.status === 'pending') note('Asking T3 Code …')
  if (!project.threads.length) {
    if (project.t3.status === 'ok') note('No open chat in T3 Code.')
    if (project.inHerdr) note(project.herdr?.status === 'ok' ? 'Running in herdr.' : 'Last seen in herdr.')
    if (project.herdr?.status === 'unavailable') note('herdr is not reachable.')
  }
  for (const thread of project.threads) {
    const { node: chat, open } = chatElement(project, thread)
    chat.className = 'chat'
    chat.dataset.key = 'chat-' + thread.id
    chat.dataset.state = thread.state ?? 'unknown'
    chat.append(span('title', thread.title || 'Untitled'),
      span('state', open ? stateName(thread.state) : 'No valid T3 link'), timestamp(thread.updatedAt))
    chats.append(chat)
  }
  if (local || data?.demo) {
    const actions = document.createElement('div')
    actions.className = 'choices'
    for (const place of /** @type {const} */ (['t3', 'herdr'])) {
      if (place === 'herdr' && (!project.inHerdr || data?.demo)) continue
      const button = quickAction(project, place)
      button.className = 'choice'
      button.dataset.key = 'dialog-' + button.dataset.key
      button.append(button.title)
      actions.append(button)
    }
    chats.append(actions)
  } else if (!mac) {
    const link = document.createElement('a')
    link.className = 'choice'
    link.href = phoneLink(project)
    link.dataset.key = 'new-' + project.id
    link.append(icon('plus'), 'New chat in T3 Code')
    chats.append(link)
  }
}

/** @typedef {{name: string, projects: ProjectView[]}} Group */

/** Most urgent first. */
const lanes = /** @type {const} */ ([
  ['needs_input', 'needs you'], ['working', 'working'], ['to_review', 'to review'], ['quiet', 'quiet'],
])

/** @param {Group} group */
function laneOf(group) {
  return lanes.find(([state]) => group.projects.some(p => p.state === state))?.[0] ?? 'quiet'
}

/** @param {string | null} iso */
function shortAge(iso) {
  if (!iso) return ''
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'now'
  return minutes < 60 ? minutes + 'm' : minutes < 1440 ? Math.floor(minutes / 60) + 'h' : Math.floor(minutes / 1440) + 'd'
}

/** @param {Group} group */
function laneRow(group) {
  const lane = laneOf(group)
  const row = document.createElement('button')
  row.type = 'button'
  row.className = 'lane-row'
  row.dataset.key = 'lane-' + group.name
  row.dataset.state = lane
  row.setAttribute('aria-expanded', String(opened === group.name))
  /** @param {State} state */
  const count = state => group.projects.filter(p => p.state === state).length
  const details = [
    count('needs_input') && count('needs_input') + ' waiting',
    count('working') && count('working') + ' working',
    count('to_review') && count('to_review') + ' done',
  ].filter(Boolean).join(', ')
  const latest = group.projects.map(p => p.updatedAt).filter(date => date !== null).sort().at(-1) ?? null
  const time = timestamp(latest)
  time.textContent = shortAge(latest)
  row.append(span('dot', ''), span('name', group.name), time)
  if (details) row.append(span('detail', details))
  row.addEventListener('click', () => {
    opened = opened === group.name && narrow.matches ? null : group.name
    render()
  })
  return row
}

/** @param {Group} group */
function groupDetail(group) {
  const detail = document.createElement('div')
  detail.className = 'detail-pane'
  const column = document.createElement('section')
  const heading = document.createElement('h2')
  heading.textContent = 'projects'
  column.append(heading, ...group.projects.map(projectRow))
  const chats = document.createElement('section')
  const title = document.createElement('h2')
  title.textContent = 'open chats in T3'
  chats.append(title)
  for (const project of group.projects) {
    if (!project.threads.length) continue
    const name = document.createElement('h3')
    name.textContent = project.name
    chats.append(name)
    for (const thread of project.threads) {
      const { node: line } = chatElement(project, thread)
      line.className = 'chat-line'
      line.dataset.key = 'line-' + thread.id
      line.dataset.state = thread.state ?? 'unknown'
      const label = span('title', thread.title || 'Untitled')
      label.title = thread.title
      line.append(span('dot', ''), label, span('hidden', stateName(thread.state)))
      chats.append(line)
    }
  }
  if (chats.childElementCount === 1) chats.append(span('vacant', 'No open chats in T3'))
  // On a phone the project already opens the chat. A second list below only confuses.
  detail.append(column, ...(narrow.matches ? [] : [chats]))
  return detail
}

/** @param {Group[]} all */
function waitingView(all) {
  if (!all.some(group => group.name === opened)) opened = null
  if (!opened && !narrow.matches) {
    opened = lanes.flatMap(([state]) => all.filter(group => laneOf(group) === state))[0]?.name ?? null
  }
  const chosen = all.find(group => group.name === opened)
  const list = document.createElement('nav')
  list.setAttribute('aria-label', 'Who is waiting?')
  for (const [state, label] of lanes) {
    const members = all.filter(group => laneOf(group) === state)
    if (!members.length && state !== 'needs_input') continue
    const lane = document.createElement('section')
    lane.className = 'lane'
    const heading = document.createElement('h2')
    heading.dataset.state = state
    heading.append(label + ' ', span('amount', String(members.length)))
    lane.append(heading)
    if (!members.length) lane.append(span('vacant', 'all answered'))
    for (const group of members) {
      lane.append(laneRow(group))
      if (narrow.matches && group === chosen) lane.append(groupDetail(group))
    }
    list.append(lane)
  }
  return chosen && !narrow.matches ? [list, groupDetail(chosen)] : [list]
}

/** @param {string} name @param {ProjectView[]} projects @param {boolean} filtered */
function groupSection(name, projects, filtered) {
  const section = document.createElement('details')
  const folded = filtered ? temporary : collapsed
  section.open = !folded.has(name)
  const summary = document.createElement('summary')
  summary.dataset.key = 'group-' + name
  const title = document.createElement('h2')
  title.textContent = name
  summary.append(title, span('amount', String(projects.length)))
  section.append(summary)
  if (projects.length) section.append(...projects.map(projectRow))
  else section.append(span('vacant', 'No projects yet'))
  section.addEventListener('toggle', () => {
    if (!section.isConnected) return
    if (section.open) folded.delete(name)
    else folded.add(name)
    if (!filtered) {
      try { localStorage.setItem(storageKey, JSON.stringify([...collapsed])) } catch { /* Only in this tab. */ }
    }
  })
  return section
}

/** @param {ProjectView[]} projects */
function showNotice(projects) {
  const notes = []
  if (disconnected) notes.push(received ? 'Connection lost. ' + lastSeen(received) : phone ? 'No connection to your computer. Is Tailscale on?' : product + ' is not running')
  if (data?.configError) notes.push('The configuration file is invalid. Showing the last good one')
  const notFound = projects.some(p => p.t3.problem === 'missing')
  if (notFound) notes.push('The t3 command was not found. Install it or add it to PATH. Projects are listed without chat status')
  for (const key of /** @type {const} */ (['t3', 'herdr'])) {
    const sources = projects.map(p => p[key]).filter(source => source !== null)
    const old = sources.filter(s => s.status === 'stale' && s.asOf).map(s => s.asOf ?? '').sort()[0]
    const missing = sources.filter(s => s.status === 'unavailable').length
    const name = key === 't3' ? 'T3' : 'herdr'
    if (old) notes.push(name + ' is not current. ' + lastSeen(old))
    if (missing && !(key === 't3' && notFound)) {
      const source = key === 't3' ? 'T3 Code' : name
      notes.push(missing === sources.length ? source + ' is not running or not reachable' : source + ' did not answer for some projects')
    }
  }
  if (!notes.length && data?.refreshing && projects.some(p => p.t3.status === 'pending' || p.herdr?.status === 'pending')) {
    notes.push('Updating projects …')
  }
  const text = notes.join(' · ')
  if (notice.textContent !== text) notice.textContent = text
}

/** @param {string} key */
function restoreFocus(key) {
  const target = Array.from(document.querySelectorAll('[data-key]')).find(el => el instanceof HTMLElement && el.dataset.key === key)
  if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  else search.focus({ preventScroll: true })
}

function render() {
  const active = document.activeElement
  const key = active instanceof HTMLElement && active.dataset.key
  const projects = data?.groups.flatMap(group => group.projects) ?? []
  showNotice(projects)
  if (!data) {
    if (dialog.open) dialog.close()
    element('chats').replaceChildren()
    element('project').textContent = ''
    groups.replaceChildren()
    element('total').textContent = ''
    element('needed').textContent = 'No data'
    filter.disabled = true
    element('empty').hidden = false
    element('setup').hidden = true
    element('message').textContent = denied ? 'Access denied. Check the allowed hosts and logins on the computer.' : 'No data yet.'
    reset.hidden = false
    reset.textContent = 'Try again'
    return
  }
  const required = projects.filter(project => project.state === 'needs_input').length
  const query = search.value.trim().toLowerCase()
  // The search shows matches from all groups, whichever view is chosen.
  const waiting = view === 'waiting' && !query
  const filtered = !waiting && (needsOnly || !!query)
  filter.hidden = view === 'waiting'
  groups.className = waiting ? 'waiting' : 'all'
  for (const name of /** @type {const} */ (['waiting', 'all'])) element('view-' + name).setAttribute('aria-pressed', String(view === name))
  element('total').textContent = projects.length + (projects.length === 1 ? ' project' : ' projects')
  element('badge').hidden = !data.demo
  document.title = required ? '(' + required + ') ' + product : product
  const unknown = projects.length > 0 && projects.every(project => project.state === null)
  const count = required === 1 ? '1 needs you' : required + ' need you'
  element('needed').textContent = unknown ? 'Status unknown' : count
  filter.disabled = unknown && !needsOnly
  filter.dataset.active = String(required > 0)
  filter.setAttribute('aria-pressed', String(needsOnly))
  filter.title = needsOnly ? 'Show all projects' : 'Show only projects that need you'
  const sections = waiting && projects.length ? waitingView(data.groups) : []
  if (!waiting) for (const group of data.groups) {
    const match = group.name.toLowerCase().includes(query)
    const visible = group.projects.filter(p => (!needsOnly || view === 'waiting' || p.state === 'needs_input')
      && (match || p.name.toLowerCase().includes(query)))
    if (visible.length || !filtered) sections.push(groupSection(group.name, visible, filtered))
  }
  groups.replaceChildren(...sections)
  element('empty').hidden = sections.length > 0
  element('message').textContent = filtered ? 'No matching projects.' : 'No projects yet. Run this in a terminal, then come back:'
  element('setup').hidden = filtered || !data.setup
  element('command').textContent = data.setup ?? ''
  reset.hidden = !filtered
  reset.textContent = 'Show all projects'
  if (dialog.open) {
    const project = projects.find(p => p.id === selected)
    if (project) showChats(project)
    else dialog.close()
  }
  if (key) restoreFocus(key)
}

for (const name of /** @type {const} */ (['waiting', 'all'])) {
  element('view-' + name).addEventListener('click', () => {
    view = name
    search.value = ''
    try { localStorage.setItem(viewKey, name) } catch { /* Only until the next load. */ }
    render()
  })
}
narrow.addEventListener('change', () => render())
element('settings-button').addEventListener('click', () => settings.showModal())
search.addEventListener('input', () => { temporary.clear(); if (data) render() })
filter.addEventListener('click', () => { needsOnly = !needsOnly; temporary.clear(); render() })
reset.addEventListener('click', () => {
  if (!data) return void refresh()
  search.value = ''
  needsOnly = false
  render()
  search.focus()
})
document.addEventListener('keydown', event => {
  if (dialog.open || demoDialog.open || settings.open || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
  if (event.key === '/' && document.activeElement !== search) {
    event.preventDefault()
    search.focus()
    search.select()
  }
})
for (const modal of [dialog, demoDialog, settings]) {
  modal.querySelector('.close')?.addEventListener('click', () => modal.close())
  modal.addEventListener('click', event => {
    if (event.target === modal) modal.close()
  })
}
dialog.addEventListener('close', () => { restoreFocus(selected); selected = '' })

/** @type {AbortController | null} */
let loading = null
let timer = 0
let nextCycle = 0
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
      needsOnly = false
      return
    }
    if (!response.ok) throw new Error('Request failed')
    const next = await response.json()
    if (next.version !== 1 || !Array.isArray(next.groups)) throw new Error('Unknown format')
    data = next
    denied = false
    received = new Date().toISOString()
    disconnected = false
  } catch {
    if (document.hidden) return
    disconnected = true
  } finally {
    window.clearTimeout(timeout)
    loading = null
    if (!document.hidden) {
      render()
      const wait = data?.refreshing ? 1_500 : Math.max(1_500, nextCycle - Date.now())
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
void refresh()

