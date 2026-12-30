import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collect, command, describe, find } from '../src/cli.ts'
import { catalog } from '../src/config.ts'
import { serve } from '../src/server.ts'
import { example } from './example.ts'

test('An exact name wins, groups are searched too', async () => {
  const sample = example()
  await sample.overview.refresh()
  const rows = collect(catalog(sample.settings), sample.overview.snapshot())
  assert.equal(rows.length, 45)
  assert.deepEqual(find(rows, 'STENCIL').map(row => row.path), ['/sample/p8'])
  assert.equal(find(rows, 'garden').length, 9)
  assert.equal(find(rows, 'nowhere').length, 0)
  assert.match(describe(find(rows, 'folding-plan')), /^Workshop\n {2}folding-plan · needs you · \/sample\/p0\n {4}chat "Check the spacing"/)
})

test('list asks the running server, path and open need exactly one match', async t => {
  const sample = example()
  await sample.overview.refresh()
  const server = await serve({ live: sample.live, port: 0, log: () => {} })
  t.after(() => { server.close(); server.closeAllConnections() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const opened: string[] = []
  const settings = { ...sample.settings, port: address.port }
  const open = async (place: string, target: { path: string }) => { opened.push(place + ' ' + target.path) }
  const listed = JSON.parse(await command('list', 'stencil', { settings, json: true }))
  assert.equal(listed[0].path, '/sample/p8')
  assert.equal(await command('open', 'stencil', { settings, open }), 'stencil is open in T3 Code.')
  assert.deepEqual(opened, ['t3 /sample/p8'])
  assert.equal(await command('path', 'stencil', { settings }), '/sample/p8')
  await assert.rejects(command('open', 'garden', { settings, open }), /Several projects/)
  await assert.rejects(command('path', 'nowhere', { settings }), /No project matches/)
  await assert.rejects(command('open', 'stencil', { settings: { ...settings, herdr: false }, herdr: true, open }), /herdr is not enabled/)
  await assert.rejects(command('list', '', { settings: { groups: [] } }), /No projects yet/)
  assert.equal(opened.length, 1)
})

test('Human-readable lists keep returned labels, paths and chat fields on their own lines', async () => {
  const sample = example()
  await sample.overview.refresh()
  const row = collect(catalog(sample.settings), sample.overview.snapshot())[0]!
  const bad = 'Name\u202e\u001b\nTail'
  row.group = row.name = row.path = bad
  row.threads = [{ ...row.threads[0]!, title: bad, id: bad }]
  const output = describe([row])
  assert.equal(output.split('\n').length, 3)
  assert.doesNotMatch(output, /\p{Bidi_Control}/u)
  assert.ok(!output.includes('\u001b'))
})

test('One unreadable list does not label the computer offline', () => {
  const sample = example()
  const row = collect(catalog(sample.settings), sample.overview.snapshot())[0]!
  row.machine = 'Desk'
  row.t3 = { status: 'unavailable', asOf: null, problem: 'unreachable' }
  assert.match(describe([row]), /Desk · unknown · could not read chats/)
})
