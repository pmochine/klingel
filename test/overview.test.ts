import test from 'node:test'
import assert from 'node:assert/strict'
import { draftLink, threadLink } from '../public/links.js'
import { catalog } from '../src/config.ts'
import { createOverview } from '../src/overview.ts'
import { readJson } from '../src/run.ts'
import { markDone, parseThreads, readThreads } from '../src/threads.ts'

const row = {
  threadId: 'red', title: 'Pick a color', link: 'https://app.t3.codes/threads/sample/red',
  status: 'completed', snoozed: false, settled: false, waitingForInput: false,
  updatedAt: '2026-03-03T11:00:00.000Z',
}
const groups = catalog({ groups: [{ name: 'Color wheel', projects: [
  { name: 'Blue', path: '/sample/blue' }, { name: 'Red', path: '/sample/red' },
  { name: 'Twice', path: '/sample/red/' },
] }] })

test('Questions come before work, completion is not a read state, unknown stays open', () => {
  assert.equal(parseThreads([row]).state, 'quiet')
  assert.equal(parseThreads([{ ...row, status: 'waiting' }]).state, 'working')
  assert.equal(parseThreads([{ ...row, status: 'something-new' }]).state, null)
  assert.equal(parseThreads([{ ...row, status: 'running' }, { ...row, waitingForInput: true }]).state, 'needs_input')
  assert.equal(parseThreads([{ ...row, status: 'failed' }, { ...row, status: 'running' }]).state, 'failed')
  assert.equal(parseThreads([{ ...row, status: 'failed', settled: true }]).state, 'quiet')
  assert.equal(parseThreads([{ ...row, status: 'failed' }, { ...row, waitingForInput: true }]).state, 'needs_input')
  const list = [{ ...row, status: 'running' }, { ...row, threadId: 'read' }, { ...row, threadId: 'news' }]
  const done = markDone(parseThreads(list), new Set(['news', row.threadId]))
  assert.deepEqual(done.threads.map(thread => thread.state).sort(), ['done', 'quiet', 'working'])
  assert.equal(done.state, 'working')
  assert.equal(markDone(parseThreads(list.slice(1)), new Set(['news'])).state, 'done')
  assert.equal(parseThreads([]).state, 'quiet')
  assert.throws(() => parseThreads([{ ...row, settled: 'false' }]))
  assert.throws(() => parseThreads({}))
})

test('Snoozed and settled chats only count for the last activity', () => {
  const result = parseThreads([
    { ...row, snoozed: true, waitingForInput: true },
    { ...row, settled: true, status: 'running', updatedAt: '2025-11-02T03:00:00Z' },
    { ...row, archivedAt: row.updatedAt }, { ...row, movedTo: {} },
    { ...row, relationshipToParent: 'subagent' },
  ])
  assert.equal(result.threads.length, 0)
  assert.equal(result.updatedAt, row.updatedAt)
  assert.equal(result.state, 'quiet')
  assert.equal(parseThreads([{ ...row, updatedAt: undefined }]).updatedAt, null)
})

test('The open chat limit rejects a flood without counting settled or snoozed history', () => {
  const active = Array.from({ length: 1000 }, (_, i) => ({ ...row, threadId: 'sale-' + i }))
  const old = active.map(item => ({ ...item, settled: true }))
  assert.equal(parseThreads([...old, ...active, { ...row, snoozed: true }]).threads.length, 1000)
  assert.throws(() => parseThreads([...active, { ...row, waitingForInput: true }]), /Too many/)
})

test('Only the documented address of the matching chat is accepted', () => {
  assert.equal(threadLink(row.link, 'red'), row.link)
  assert.equal(threadLink(row.link, 'red', true), 't3code://threads/sample/red')
  assert.equal(threadLink(row.link + '%3A1', 'red:1', true), 't3code://threads/sample/red%3A1')
  for (const link of [
    'javascript:alert(1)', 'http://app.t3.codes/threads/sample/red', 't3code://new?prompt=go',
    'https://app.t3.codes.evil.test/threads/sample/red', 'https://app.t3.codes@evil.test/threads/sample/red',
    'https://app.t3.codes/threads/%2e%2e/red', 'https://app.t3.codes/threads/%ZZ/red',
    row.link + '?prompt=go', row.link + '#a', row.link + '/more', row.link + 'z',
    null, 'data:text/html,test',
  ]) assert.equal(threadLink(link, 'red', true), null)
  const title = '<img src=x onerror=alert(1)>'
  const result = parseThreads([{ ...row, title, link: 'javascript:alert(1)', message: 'secret' }])
  assert.equal(result.threads[0]?.title, title)
  assert.equal(result.threads[0]?.link, null)
  assert.ok(!JSON.stringify(result).includes('secret'))
  // Titles reach the terminal through "list".
  assert.equal(parseThreads([{ ...row, title: 'a\u001b[2Jb\nc' }]).threads[0]?.title, 'a [2Jb c')
})

test('One read serves several devices and tells nobody the folder', async () => {
  let calls = 0
  const overview = createOverview(groups, {
    async readThreads(path) {
      calls++
      return parseThreads(path.endsWith('blue') ? [row] : [{ ...row, waitingForInput: true, settled: true }])
    },
  })
  await Promise.all([overview.get(), overview.get(), overview.get()])
  const result = await overview.get()
  assert.equal(calls, 2)
  assert.equal(result.version, 1)
  assert.equal(result.refreshing, false)
  const [blue, red] = result.groups[0]!.projects
  assert.equal(result.groups[0]!.projects.length, 2)
  assert.equal(blue?.state, 'quiet')
  assert.equal(blue?.threads.length, 1)
  assert.equal(red?.state, 'quiet')
  assert.equal(red?.threads.length, 0)
  assert.ok(!JSON.stringify(result).includes('/sample/blue'))
})

test('A partial outage keeps the last good data, other projects stay fresh', async () => {
  let now = Date.parse(row.updatedAt)
  let fail = false
  const overview = createOverview(groups, {
    async readThreads(path) {
      if (fail && path.endsWith('blue')) throw new Error('do not pass on')
      return parseThreads([{ ...row, waitingForInput: !fail }])
    },
  }, () => now)
  await overview.refresh()
  now += 15_000
  fail = true
  const previous = await overview.get()
  assert.ok(previous.refreshing)
  await overview.refresh()
  const [blue, red] = overview.snapshot().groups[0]!.projects
  assert.equal(blue?.t3.status, 'stale')
  assert.equal(blue?.t3.problem, 'unreachable')
  assert.equal(blue?.t3.asOf, row.updatedAt)
  assert.equal(blue?.state, 'needs_input')
  assert.equal(blue?.threads[0]?.link, row.link)
  assert.equal(red?.t3.status, 'ok')
  assert.equal(red?.state, 'quiet')
  fail = false
  now += 15_000
  await overview.refresh()
  assert.equal(overview.snapshot().groups[0]?.projects[0]?.t3.status, 'ok')
})

test('No invented quiet state on failure or timeout before the first answer', async () => {
  const overview = createOverview(groups, {
    async readThreads() {
      return parseThreads(await readJson(process.execPath, ['-e', 'setTimeout(()=>{}, 10000)'], 60))
    },
  })
  assert.equal(overview.snapshot().groups[0]?.projects[0]?.t3.status, 'pending')
  await overview.refresh()
  const project = overview.snapshot().groups[0]!.projects[0]!
  assert.equal(project.state, null)
  assert.equal(project.t3.status, 'unavailable')
  assert.equal(project.t3.asOf, null)
})

test('Subprocesses get literal arguments, output and run time are limited', async () => {
  const arg = '$(not-a-command) && /sample/red'
  assert.equal(await readJson(process.execPath, ['-e', 'console.log(JSON.stringify(process.argv[1]))', arg]), arg)
  await assert.rejects(readJson(process.execPath, ['-e', 'console.log("a".repeat(2200000))']), { problem: 'unreachable' })
  await assert.rejects(readJson(process.execPath, ['-e', 'console.log("not JSON")']), { problem: 'unreachable' })
  await assert.rejects(readJson('/sample/no-such-program', []), { problem: 'missing' })
})

test('Even a long local read gets a full pause before the next poll', async () => {
  let now = 0
  let reads = 0
  const overview = createOverview(groups, {
    async readThreads() { reads++; now += 20_000; return parseThreads([]) },
  }, () => now)
  await overview.refresh()
  assert.equal(reads, 2)
  await overview.get()
  now += 13_999
  await overview.refresh()
  assert.equal(reads, 2)
  now++
  await overview.refresh()
  assert.equal(reads, 4)
})

test('While a source is slow, links and time are kept', async () => {
  let now = Date.parse(row.updatedAt)
  let finish = () => {}
  const delayed = new Promise<void>(resolve => { finish = resolve })
  let slow = false
  let calls = 0
  const overview = createOverview(groups, {
    async readThreads(path) {
      calls++
      if (slow && path.endsWith('blue')) await delayed
      return parseThreads([{ ...row, status: slow ? 'running' : 'completed' }])
    },
  }, () => now)
  await overview.refresh()
  slow = true
  now += 15_000
  const pending = overview.refresh()
  now += 1_500
  assert.equal(overview.snapshot().groups[0]!.projects[0]?.t3.status, 'ok')
  now += 10_000
  const response = await overview.get()
  const [blue, red] = response.groups[0]!.projects
  assert.ok(response.refreshing)
  assert.equal(blue?.t3.status, 'stale')
  assert.equal(blue?.t3.asOf, row.updatedAt)
  assert.equal(blue?.threads[0]?.link, row.link)
  assert.equal(overview.snapshot().groups[0]!.projects[1]?.state, 'working')
  assert.equal(red?.name, 'Red')
  assert.equal(calls, 4)
  finish()
  await pending
  assert.equal(overview.snapshot().groups[0]!.projects[0]?.state, 'working')
  assert.equal(overview.snapshot().groups[0]!.projects[0]?.t3.status, 'ok')
})

test('A long round of reads does not make its first project look outdated', async () => {
  let now = 1_000_000
  const overview = createOverview(groups, {
    async readThreads() {
      await new Promise(resolve => setImmediate(resolve))
      now += 12_000
      return parseThreads([])
    },
  }, () => now)
  const status = () => overview.snapshot().groups[0]!.projects[0]!.t3.status
  await overview.refresh()
  now += 14_000
  assert.equal(status(), 'ok')
  await overview.refresh()
  assert.equal(status(), 'ok')
  now += 26_000
  assert.equal(status(), 'stale')
})

test('A question in a subagent reaches its main chat, and a failed look is never called work', async () => {
  const old = new Date(Date.now() - 60_000).toISOString()
  const helper = (id: string) => ({ kind: 'subagent', childThreadId: id })
  const main = (...ids: string[]) => ({ ...row, status: 'waiting', pendingBackgroundTasks: ids.map(helper) })
  const asked: string[] = []
  const reply: Record<string, object> = {
    busy: { pendingRequestCount: 0, updatedAt: old },
    'thread:a%3Ab': { pendingRequestCount: 1, updatedAt: old },
    fresh: { pendingRequestCount: 1, updatedAt: new Date().toISOString() },
    strange: {},
  }
  const state = async (...rows: object[]) => {
    const list = await readThreads('/sample', async id => {
      asked.push(id)
      if (!reply[id]) throw new Error('offline')
      return { thread: { threadId: id, ...reply[id] }, messages: [{ text: 'secret' }] }
    }, async () => rows)
    assert.ok(!JSON.stringify(list).includes('secret'))
    return list.state
  }
  assert.equal(await state(main('busy')), 'working')
  assert.equal(await state(main('busy', 'thread:a%3Ab')), 'needs_input')
  // The main chat gets half a minute to answer by itself.
  assert.equal(await state(main('fresh')), 'working')
  for (const id of ['gone', 'strange', '--help']) assert.equal(await state(main('busy', id)), null)
  assert.ok(!asked.includes('--help'))
  assert.equal(await state(main('gone', 'thread:a%3Ab')), 'needs_input')
  // Nobody asks about chats that are running, already red, settled or without subagents.
  asked.length = 0
  assert.equal(await state({ ...main('busy'), status: 'running' }, { ...main('busy'), settled: true }), 'working')
  assert.equal(await state({ ...main('busy'), waitingForInput: true }), 'needs_input')
  assert.equal(await state({ ...row, status: 'waiting' }), 'working')
  assert.deepEqual(asked, [])
  assert.equal(await state(main('busy', 'busy', 'busy', 'busy', 'busy')), null)
  assert.equal(asked.length, 4)
})

test('After a pause the page only warns once the new read hangs', async () => {
  let now = 1_000_000
  let finish = () => {}
  let wait = false
  const overview = createOverview(catalog({ groups: [{ name: 'Sample', projects: [{ name: 'Clay', path: '/sample/clay' }] }] }), {
    async readThreads() {
      if (wait) await new Promise<void>(resolve => { finish = resolve })
      return parseThreads([])
    },
  }, () => now)
  const status = () => overview.snapshot().groups[0]!.projects[0]!.t3.status
  await overview.refresh()
  now += 600_000
  assert.equal(status(), 'stale')
  wait = true
  const running = overview.refresh()
  assert.equal(status(), 'ok')
  now += 11_000
  assert.equal(status(), 'stale')
  finish()
  await running
  assert.equal(status(), 'ok')
})

test('Environment IDs match configuration syntax. A T3 thread ID may contain an escaped slash', () => {
  for (const part of ['odd%2Fname', 'a%26b', 'a%3Db', 'a%20b', 'a%252fb']) {
    assert.equal(threadLink(`https://app.t3.codes/threads/${part}/red`, 'red'), null, part)
    assert.equal(draftLink(`t3code://new/draft?environmentId=${part}&projectId=red`), null, part)
  }
  for (const id of ['order:returns/stock%3A1.', 'sale & gift=1']) {
    const encoded = encodeURIComponent(id)
    const link = threadLink(`https://app.t3.codes/threads/shop/${encoded}`, id, true)
    assert.equal(link, 't3code://threads/shop/' + encoded)
    const parsed = new URL(link!)
    assert.equal(parsed.search, '')
    assert.deepEqual(parsed.pathname.split('/').slice(1).map(decodeURIComponent), ['shop', id])
  }
})
