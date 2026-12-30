import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { catalog, parseSettings } from '../src/config.ts'
import { parseSession } from '../src/herdr.ts'
import { activeSocket } from '../src/run.ts'
import { home } from './helpers.ts'

test('A later hidden duplicate also blocks the first entry', () => {
  const groups = catalog({ groups: [
    { name: 'Color', projects: [{ name: 'Blue', path: '/sample/indigo' }] },
    { name: 'Attic', hidden: true, projects: [{ name: 'Archive', path: '/sample/indigo/' }] },
  ] })
  assert.deepEqual(groups, [{ name: 'Color', projects: [] }])
})

test('herdr is off unless configured', () => {
  const settings = { groups: [{ name: 'Color', session: 'ink', open: 'herdr' as const, projects: [
    { name: 'Blue', path: '/sample/blue', workspace: 'w1' },
  ] }] }
  assert.deepEqual(catalog(settings)[0]?.projects, [{ name: 'Blue', path: '/sample/blue', session: undefined, workspace: undefined, opens: 't3' }])
  assert.equal(catalog({ ...settings, herdr: true })[0]?.projects[0]?.opens, 'herdr')
})

test('A duplicate adds the missing herdr session, the first name stays', () => {
  const groups = catalog({ herdr: true, groups: [
    { name: 'Color', projects: [{ name: 'Own name', path: '/sample/indigo' }] },
    { name: 'Print', session: 'sheet', projects: [{ name: 'Alias', path: '/sample/indigo/', workspace: 'w8' }] },
  ] })
  assert.deepEqual(groups[0]?.projects, [
    { name: 'Own name', path: '/sample/indigo', session: 'sheet', workspace: 'w8', opens: 't3' },
  ])
  assert.equal(groups[1]?.projects.length, 0)
})

test('Invalid paths, access lists, ports and session names fail closed', () => {
  for (const config of [
    { hosts: ['*.test'] }, { allowedLogins: ['one,two'] }, { port: 0 }, { port: 65536 }, { herdr: 'yes' },
    { groups: [{ name: 'Leaf', session: '../away', projects: [] }] },
    { groups: [{ name: 'Leaf', projects: [{ name: 'Line', path: 'relative' }] }] },
    { groups: [{ name: 'Leaf', projects: [] }, { name: 'Leaf', projects: [] }] },
  ]) assert.throws(() => parseSettings(JSON.stringify({ groups: [], ...config })))
  assert.throws(() => parseSettings('{'), /not valid JSON/)
  assert.throws(() => parseSettings('{"groups":[{"name":"a","projects":[{"name":"b","path":"c"}]}]}'), /groups\[0\]\.projects\[0\]\.path/)
})

test('No list command runs without a live socket', async t => {
  const { folder } = home(t)
  mkdirSync(join(folder, 'sample'))
  writeFileSync(join(folder, 'sample', 'herdr.sock'), '')
  await assert.rejects(activeSocket('gone', folder))
  await assert.rejects(activeSocket('sample', folder))
  await assert.rejects(activeSocket('..', folder))
})

test('herdr joins pane and workspace and drops terminal titles and other fields', () => {
  const ws = parseSession({ result: { workspaces: [{ workspace_id: 'w7', label: 'Setting', agent_status: 'idle' }] } },
    { result: { panes: [{ workspace_id: 'w7', cwd: '/sample/print', agent_status: 'done', terminal_title: 'internal' }] } })
  assert.deepEqual(ws, [{ id: 'w7', label: 'Setting', paths: ['/sample/print'], state: 'to_review' }])
  assert.throws(() => parseSession({}, {}))
})

test('A shell without an agent is quiet, an agent in an unknown state stays unknown', () => {
  const state = (...panes: object[]) => parseSession(
    { result: { workspaces: [{ workspace_id: 'w1', label: 'Sample', agent_status: 'unknown' }] } },
    { result: { panes: panes.map(pane => ({ workspace_id: 'w1', cwd: '/sample', ...pane })) } })[0]?.state
  assert.equal(state({ agent_status: 'unknown' }), 'quiet')
  assert.equal(state({ agent: 'claude', agent_status: 'unknown' }), null)
  assert.equal(state({ agent_status: 'unknown' }, { agent: 'claude', agent_status: 'working' }), 'working')
})

test('Configuration labels and paths reject text direction overrides', () => {
  const unsafe = 'Garden\u202eColors'
  for (const [name, path] of [[unsafe, '/example'], ['Plants', '/example/' + unsafe]]) {
    assert.throws(() => parseSettings(JSON.stringify({ groups: [{ name: 'Shop', projects: [{ name, path }] }] })))
  }
})
