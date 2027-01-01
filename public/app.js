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
const filter = /** @type {HTMLButtonElement} */ (element('attention'))
const dialog = /** @type {HTMLDialogElement} */ (element('chooser'))
const demoDialog = /** @type {HTMLDialogElement} */ (element('demo-chat'))
const settings = /** @type {HTMLDialogElement} */ (element('settings'))
const product = document.querySelector('h1')?.textContent ?? ''
const approvalHint = () => t('approvalHint', { command: '\u2066' + document.body.dataset.command + ' --port 0\u2069' })
const groups = element('groups')
const notice = element('notice')
const reset = element('reset')
const restore = element('manage-empty')
// WebKit on macOS can skip controls without an explicit tab stop.
for (const control of document.querySelectorAll('button, select, input[type=checkbox]')) control.setAttribute('tabindex', '0')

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
const embedded = window !== parent && location.search === '?t3' && location.hostname === '127.0.0.1'
const desktop = 't3code://app'
if (embedded) document.documentElement.classList.add('embedded')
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
/** @param {string} project @param {string} app @param {boolean} [failed] */
function showToast(project, app, failed = false) {
  const toast = element('toast')
  window.clearTimeout(toastTimer)
  const message = t(failed ? 'openFailed' : 'opening', { project: '{project}', app })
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
/** @param {HTMLElement} from @param {ProjectView} project @param {'t3' | 'herdr'} place */
async function openProject(from, project, place) {
  if (data?.demo) return demoChat(from, project)
  if (byLink(project) && !opensHere(project)) return
  const key = place + '-' + project.id
  if (opening.has(key)) return
  opening.add(key)
  const source = layers.at(-1)
  const name = place === 't3' ? 'T3 Code' : 'herdr'
  showToast(project.name, name)
  try {
    const response = await fetch('/api/open', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: project.id, target: place }),
    })
    if (response.status === 409) return unavailable(from, project)
    if (!response.ok) throw new Error('Not opened')
    if (source?.modal === dialog && source === layers.at(-1)) dismiss(dialog)
  } catch {
    showToast(project.name, name, true)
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
        parent.postMessage({ type: 'thread', environment: decodeURIComponent(environment), id: decodeURIComponent(thread) }, desktop)
      } else if (opensHere(project)) {
        return void openProject(link, project, 't3')
      } else {
        parent.postMessage({ type: 'project', environment: target.searchParams.get('environmentId'), id: target.searchParams.get('projectId') }, desktop)
      }
      if (dialog.open) dismiss(dialog)
    } catch {
      showToast(project.name, 'T3 Code', true)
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
    if (asOf) issue.title = t('stale', { source: machine, time: lastSeen(asOf) })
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
  if (project.opens === 'herdr' && local && !byLink(project)) return null
  const thread = project.threads[0]
  if (project.threads.length === 1 && thread) return threadLink(thread.link, thread.id, app || byLink(project))
  if (byLink(project)) return project.threads.length ? null : draftLink(project.draft)
  return !project.threads.length && !mac && (!local || phone) && project.opens === 't3' ? phoneLink(project) : null
}

/** @param {ProjectView} project @param {'t3' | 'herdr'} place */
function quickAction(project, place) {
  const link = byLink(project) && draftLink(project.draft)
  const button = link ? document.createElement('a') : makeButton()
  button.className = 'quick'
  button.dataset.key = place + '-' + project.id
  button.title = place === 't3' ? t('newChat') : t('openHerdr')
  button.setAttribute('aria-label', [button.title, project.name, machineName(project)].filter(Boolean).join(', '))
  button.append(icon(place === 't3' ? 'plus' : 'terminal'))
  if (button instanceof HTMLAnchorElement && link) {
    button.href = link
    guard(button, project)
    button.tabIndex = 0
  } else button.addEventListener('click', () => void openProject(button, project, place))
  return button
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
  const direct = !offline(project) && local && !byLink(project) && !data?.demo && (project.opens === 'herdr' || !project.threads.length)
  if (row instanceof HTMLAnchorElement && href) {
    row.href = href
    guard(row, project)
    row.tabIndex = 0
  } else if (data?.demo && project.threads.length < 2) {
    row.addEventListener('click', () => demoChat(row, project, only))
  } else if (direct) {
    row.title = project.opens === 'herdr' ? t('openHerdr') : t('newChat')
    row.addEventListener('click', () => void openProject(row, project, project.opens))
  } else {
    row.setAttribute('aria-haspopup', 'dialog')
    row.addEventListener('click', async () => {
      selected = project.id
      showChats(project)
      present(dialog, row)
      if (!project.machine && offline(project) && await connected(project).catch(() => false)) {
        if (loading) changedDuringRefresh = true
        else void refresh()
      }
    })
  }
  const name = identity(project)
  const primary = span('primary', '')
  primary.append(span('dot', ''), name)
  if (project.threads.length > 1) {
    const count = span('count', digits(project.threads.length))
    count.setAttribute('aria-label', counted('chats', project.threads.length))
    primary.append(count)
  }
  const issues = [project.t3, project.herdr].filter(source => source?.status === 'stale' || source?.status === 'unavailable')
  if (issues.length && !project.machine && !offline(project)) {
    const warning = span('warning', '!')
    warning.title = t('incomplete')
    warning.setAttribute('aria-label', warning.title)
    primary.append(warning)
  }
  row.append(primary, span('state', offline(project) ? t('notConnected') : stateName(project.state)), timestamp(project.updatedAt))
  const item = document.createElement('div')
  item.className = 'item'
  item.append(row)
  if (!offline(project) && (local || data?.demo) && (!byLink(project) || draftLink(project.draft))) {
    const actions = span('actions', '')
    if ((project.opens === 't3' || byLink(project)) && project.threads.length) actions.append(quickAction(project, 't3'))
    if (!byLink(project) && project.opens === 't3' && project.inHerdr && !data?.demo) actions.append(quickAction(project, 'herdr'))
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
  if (project.t3.status === 'stale' && project.t3.asOf) note(t('stale', { source: 'T3', time: lastSeen(project.t3.asOf) }))
  if (!missing && !offline(project) && project.t3.status === 'unavailable') note(t('unreachable', { source: 'T3 Code' }))
  if (project.t3.status === 'pending') note(t('asking'))
  if (!offline(project) && !project.threads.length) {
    if (project.t3.status === 'ok') note(t('noChat'))
    if (project.inHerdr) note(t(project.herdr?.status === 'ok' ? 'inHerdr' : 'lastHerdr'))
    if (project.herdr?.status === 'unavailable') note(t('unreachable', { source: 'herdr' }))
  }
  for (const thread of project.threads) {
    const { node: chat, open } = chatElement(project, thread)
    chat.className = 'chat'
    chat.dataset.key = 'chat-' + project.id + '-' + thread.id
    chat.dataset.state = thread.state ?? 'unknown'
    chat.append(nameSpan('title', thread.title),
      span('state', open ? stateName(thread.state) : offline(project) ? t('remoteOld') : t('badLink')), timestamp(thread.updatedAt))
    chats.append(chat)
  }
  if (offline(project) || missing) return
  if (byLink(project)) {
    if (draftLink(project.draft)) {
      const link = quickAction(project, 't3')
      link.className = 'choice'
      link.dataset.key = 'dialog-' + link.dataset.key
      link.append(link.title)
      chats.append(link)
    } else if (!project.threads.length && project.t3.asOf) note(t('noDraft'))
    if (!embedded) note(t('environmentHint'))
  } else if (local || data?.demo) {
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
    guard(link, project)
    link.tabIndex = 0
    link.dataset.key = 'new-' + project.id
    link.append(icon('plus'), t('newChat'))
    chats.append(link)
  }
}

/** @typedef {{name: string, projects: ProjectView[]}} Group */

/** Most urgent first. */
const lanes = /** @type {const} */ (['needs_input', 'working', 'to_review', 'notConnected', 'quiet'])

/** @param {Group} group */
function laneOf(group) {
  for (const lane of lanes) {
    const matches = group.projects.filter(p => lane === 'notConnected' ? offline(p) : p.state === lane)
    if (matches.length) return { group, lane, matches }
  }
  return { group, lane: /** @type {const} */ ('quiet'), matches: [] }
}

/** @param {ReturnType<typeof laneOf>} member */
function laneRow({ group, lane, matches }) {
  const row = makeButton()
  row.className = 'lane-row'
  row.dataset.key = 'lane-' + group.name
  if (data?.canEdit) row.setAttribute('aria-keyshortcuts', 'F2')
  row.dataset.state = lane
  row.setAttribute('aria-expanded', String(opened === group.name))
  const latest = group.projects.map(p => p.updatedAt).filter(date => date !== null).sort().at(-1) ?? null
  row.append(span('dot', ''), nameSpan('name', group.name), timestamp(latest, true))
  // Projects with the same priority stay in the configured order.
  if (lane !== 'quiet' && matches[0]) {
    const detail = nameSpan('detail', matches[0].name)
    if (matches.length > 1) {
      const more = span('more', '+' + digits(matches.length - 1))
      more.dir = 'ltr'
      if (lane !== 'notConnected') more.setAttribute('aria-hidden', 'true')
      detail.append(' ', more)
    }
    if (lane !== 'notConnected' && group.projects.some(offline)) detail.append(' · ' + t('notConnected'))
    row.append(detail)
  }
  // Keep the full state counts for screen readers.
  const counts = []
  for (const [state, key] of /** @type {const} */ ([
    ['needs_input', 'waitingCount'], ['working', 'workingCount'], ['to_review', 'doneCount'],
  ])) {
    const count = group.projects.filter(p => p.state === state).length
    if (count) counts.push(t(key, { count: digits(count) }))
  }
  if (counts.length) row.append(span('hidden', counts.join(document.documentElement.dir === 'rtl' ? '، ' : ', ')))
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
  heading.textContent = t('projects')
  column.append(heading, ...group.projects.map(projectRow))
  const chats = document.createElement('section')
  const title = document.createElement('h2')
  title.textContent = t('openChats')
  chats.append(title)
  for (const project of group.projects) {
    if (!project.threads.length) continue
    const name = document.createElement('h3')
    name.append(isolate(project.name))
    if (machineName(project)) name.append(nameSpan('machine', machineName(project)))
    name.title = name.textContent ?? ''
    chats.append(name)
    for (const thread of project.threads) {
      const { node: line } = chatElement(project, thread)
      line.className = 'chat-line'
      line.dataset.key = 'line-' + project.id + '-' + thread.id
      line.dataset.state = offline(project) ? 'unknown' : thread.state ?? 'unknown'
      const label = nameSpan('title', thread.title)
      line.append(span('dot', ''), label, span('hidden', stateName(thread.state)))
      chats.append(line)
    }
  }
  if (chats.childElementCount === 1) chats.append(span('vacant', t('noChats')))
  // On a phone the project already opens the chat. A second list below only confuses.
  detail.append(column, ...(narrow.matches ? [] : [chats]))
  return detail
}

/** @param {Group[]} all */
function waitingView(all) {
  const grouped = all.map(laneOf)
  if (!all.some(group => group.name === opened)) opened = null
  if (!opened && !narrow.matches) {
    opened = lanes.flatMap(state => grouped.filter(member => member.lane === state))[0]?.group.name ?? null
  }
  const chosen = all.find(group => group.name === opened)
  const list = document.createElement('nav')
  list.setAttribute('aria-label', t('waiting'))
  for (const state of lanes) {
    const members = grouped.filter(member => member.lane === state)
    if (!members.length && state !== 'needs_input') continue
    const lane = document.createElement('section')
    lane.className = 'lane'
    const heading = document.createElement('h2')
    heading.dataset.state = state
    // Quiet is the catch-all for groups, including groups with no projects.
    const count = state === 'quiet' ? members.length : members.reduce((sum, member) => sum + member.matches.length, 0)
    const incomplete = !members.length && all.some(group => group.projects.some(p => p.state === null))
    heading.append((state === 'notConnected' ? t(state) : stateName(state)) + ' ', span('amount', incomplete ? '?' : digits(count)))
    lane.append(heading)
    if (!members.length) lane.append(span('vacant', t(incomplete ? 'unknownStatus' : 'answered')))
    for (const member of members) {
      lane.append(laneRow(member))
      if (narrow.matches && member.group === chosen) lane.append(groupDetail(member.group))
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
  if (data?.canEdit) summary.setAttribute('aria-keyshortcuts', 'F2')
  const title = document.createElement('h2')
  title.append(isolate(name))
  title.title = name
  const amount = span('amount', digits(projects.length))
  amount.setAttribute('aria-hidden', 'true')
  summary.append(title, amount, span('hidden', counted('projects', projects.length)))
  const waiting = projects.filter(project => project.state === 'needs_input').length
  if (waiting) {
    const status = span('state', counted('need', waiting))
    status.dataset.state = 'needs_input'
    status.prepend(span('dot', ''))
    summary.append(status)
  }
  section.append(summary)
  if (projects.length) section.append(...projects.map(projectRow))
  else section.append(span('vacant', t('noProjects')))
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
  if (disconnected) notes.push(received ? t('lost', { time: lastSeen(received) }) : phone ? t('offline') : t('stopped', { product }))
  if (data?.configError) notes.push(t('invalidConfig'))
  if (projects.some(p => p.t3.problem === 'approval')) notes.push(approvalHint())
  if (projects.some(p => p.machine && p.t3.problem === 'missing')) notes.push(t('remotePathHint'))
  const localProjects = projects.filter(project => !project.machine && !offline(project))
  const notFound = localProjects.some(p => p.t3.problem === 'missing')
  if (notFound) notes.push(t('missing'))
  for (const key of /** @type {const} */ (['t3', 'herdr'])) {
    const sources = localProjects.map(p => p[key]).filter(source => source !== null)
    const old = sources.filter(s => s.status === 'stale' && s.asOf).map(s => s.asOf ?? '').sort()[0]
    const missing = sources.filter(s => s.status === 'unavailable').length
    const name = key === 't3' ? 'T3' : 'herdr'
    if (old) notes.push(t('stale', { source: name, time: lastSeen(old) }))
    if (missing && !(key === 't3' && notFound)) {
      const source = key === 't3' ? 'T3 Code' : name
      notes.push(t(missing === sources.length ? 'down' : 'partial', { source }))
    }
  }
  if (!notes.length && data?.refreshing && projects.some(p => p.t3.status === 'pending' || p.herdr?.status === 'pending')) {
    notes.push(t('updating'))
  }
  const text = notes.join(' · ')
  if (notice.textContent !== text) notice.textContent = text
}

/** @param {string} key */
function restoreFocus(key) {
  const target = Array.from(document.querySelectorAll('[data-key]')).find(el => el instanceof HTMLElement && el.dataset.key === key)
  if (target instanceof HTMLElement) {
    target.focus({ preventScroll: true })
    if (target.closest('#name-list')) target.scrollIntoView({ block: 'nearest' })
  } else search.focus({ preventScroll: true })
}

/** @param {string} text */
function searchText(text) {
  return text.normalize('NFC').toLocaleLowerCase(document.documentElement.lang)
}

function render() {
  const active = document.activeElement
  const key = active instanceof HTMLElement && active.dataset.key
  const projects = data?.groups.flatMap(group => group.projects) ?? []
  showNotice(projects)
  element('environment-hint').hidden = embedded || !(data?.linksOnly || projects.some(project => project.machine))
  names.access(data?.canEdit === true)
  if (!data) {
    if (dialog.open) dismiss(dialog)
    element('chats').replaceChildren()
    element('project').textContent = ''
    groups.replaceChildren()
    element('total').textContent = ''
    element('needed').textContent = t('noData')
    filter.disabled = true
    element('empty').hidden = false
    element('setup').hidden = true
    restore.hidden = true
    element('message').textContent = t(denied ? 'denied' : 'noDataYet')
    reset.hidden = false
    reset.textContent = t('retry')
    return
  }
  const required = projects.filter(project => project.state === 'needs_input').length
  const query = searchText(search.value.trim())
  const matches = !query ? data.groups : data.groups.map(group => {
    if (searchText(group.name).includes(query)) return group
    return { name: group.name, projects: group.projects.filter(p =>
      searchText(p.name).includes(query) || searchText(machineName(p)).includes(query)) }
  })
  const results = query && data.machines ? matches.flatMap(group => group.projects) : projects
  const needed = results === projects ? required : results.filter(p => p.state === 'needs_input').length
  // The search shows matches from all groups, whichever view is chosen.
  const waiting = view === 'waiting' && !query
  const filtered = !waiting && (needsOnly || !!query)
  filter.hidden = view === 'waiting'
  groups.className = waiting ? 'waiting' : 'all'
  for (const name of /** @type {const} */ (['waiting', 'all'])) element('view-' + name).setAttribute('aria-pressed', String(view === name))
  element('total').textContent = counted('projects', projects.length)
  element('badge').hidden = !data.demo
  document.title = required ? '(' + digits(required) + ') ' + product : product
  if (embedded) parent.postMessage({ type: 'waiting', count: disconnected ? 0 : required }, desktop)
  const unknown = results.length > 0 && (results.every(project => project.state === null) || (!needed && results.some(offline)))
  element('needed').textContent = unknown ? t('unknownStatus') : counted('need', needed)
  filter.disabled = unknown && !needsOnly
  filter.dataset.active = String(needed > 0)
  filter.setAttribute('aria-pressed', String(needsOnly))
  filter.title = t(needsOnly ? 'showAll' : 'filter')
  const sections = waiting && projects.length ? waitingView(data.groups) : []
  if (!waiting) for (const group of matches) {
    const visible = group.projects.filter(p => !needsOnly || view === 'waiting' || p.state === 'needs_input')
    if (visible.length || !filtered) sections.push(groupSection(group.name, visible, filtered))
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
const settingsButton = element('settings-button')
settingsButton.addEventListener('click', () => present(settings, settingsButton))
const names = setupNames({ element, product, present, dismiss, changed })
for (const button of [element('manage'), restore]) {
  button.addEventListener('click', () => {
    if (data?.canEdit) void names.open(button, data.demo)
  })
}
search.addEventListener('input', () => { temporary.clear(); if (data) render() })
filter.addEventListener('click', () => { needsOnly = !needsOnly; temporary.clear(); render() })
reset.addEventListener('click', () => {
  if (!data) return void refresh()
  search.value = ''
  needsOnly = false
  render()
  search.focus()
})

/**
 * Leave Enter to the native summary, button or link.
 * @param {string} key @param {HTMLElement} from
 */
function navigationTarget(key, from) {
  const headings = 'summary, .lane-row'
  if (/^[1-9]$/.test(key)) return groups.querySelectorAll(headings)[Number(key) - 1]
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return
  const rows = Array.from(groups.querySelectorAll(
    headings + ', details[open] .row, .detail-pane .row, button.chat-line, a.chat-line',
  ))
  const current = from.closest('.item')?.querySelector('.row') ?? from
  const index = rows.indexOf(current)
  if (index < 0) return key === 'ArrowDown' ? rows[0] : rows.at(-1)
  return rows[index + (key === 'ArrowDown' ? 1 : -1)] ?? current
}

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
      if (project || key === 'lane-' + group.name || key === 'group-' + group.name) {
        void names.open(from, data.demo, { revision: data.editRevision, group: group.name, project: project?.id })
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
// Remember only the number of open dialogs in browser history. No names, titles or IDs.
/** @type {{modal: HTMLDialogElement, from: HTMLElement}[]} */
const layers = []
let goingBack = false
let returnedByBack = false
// A reload starts with a fresh list, even when it replaced an open dialog.
if (history.state?.dialogs) history.replaceState(null, '')

/** @param {HTMLDialogElement} modal @param {HTMLElement} from */
function present(modal, from) {
  if (modal.open || goingBack) return
  modal.showModal()
  layers.push({ modal, from })
  if (!embedded) history.pushState({ dialogs: layers.length }, '')
}

/** @param {HTMLDialogElement} modal */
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
    modal.close()
    names.closed(modal)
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
    if (opened === before) opened = after
    if (temporary.delete(before)) temporary.add(after)
    if (collapsed.delete(before)) {
      collapsed.add(after)
      try { localStorage.setItem(storageKey, JSON.stringify([...collapsed])) } catch { /* Only in this tab. */ }
    }
    for (const { from } of layers) {
      for (const prefix of ['lane-', 'group-']) {
        if (from.dataset.key === prefix + before) from.dataset.key = prefix + after
      }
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
      needsOnly = false
      return
    }
    if (!response.ok) throw new Error('Request failed')
    const next = await response.json()
    if (request.signal.aborted) return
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
    if (changedDuringRefresh) {
      changedDuringRefresh = false
      void refresh()
    } else if (!document.hidden) {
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
await setupLanguage(render)
if (embedded) parent.postMessage({ type: 'ready' }, desktop)
void refresh()
