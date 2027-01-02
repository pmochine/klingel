import test from 'node:test'
import assert from 'node:assert/strict'
import { catalog, parseSettings } from '../src/config.ts'

test('A later hidden duplicate also blocks the first entry', () => {
  const groups = catalog({ groups: [
    { name: 'Color', projects: [{ name: 'Blue', path: '/sample/indigo' }] },
    { name: 'Attic', hidden: true, projects: [{ name: 'Archive', path: '/sample/indigo/' }] },
  ] })
  assert.deepEqual(groups, [{ name: 'Color', projects: [] }])
})

test('A file from 0.1 with herdr and cmux settings still loads and opens in T3 Code', () => {
  const settings = parseSettings(JSON.stringify({ herdr: true, cmux: true, groups: [
    { name: 'Color', session: 'ink', open: 'herdr', projects: [{ name: 'Blue', path: '/sample/blue', workspace: 'w1', open: 'herdr' }] },
  ] }))
  assert.deepEqual(catalog(settings), [{ name: 'Color', projects: [{ name: 'Blue', path: '/sample/blue' }] }])
})

test('The first name of a duplicate stays', () => {
  const groups = catalog({ groups: [
    { name: 'Color', projects: [{ name: 'Own name', path: '/sample/indigo' }] },
    { name: 'Print', projects: [{ name: 'Alias', path: '/sample/indigo/' }] },
  ] })
  assert.deepEqual(groups, [{ name: 'Color', projects: [{ name: 'Own name', path: '/sample/indigo' }] }, { name: 'Print', projects: [] }])
})

test('Invalid paths, access lists and ports fail closed', () => {
  for (const config of [
    { hosts: ['*.test'] }, { allowedLogins: ['one,two'] }, { port: 0 }, { port: 65536 },
    { groups: [{ name: 'Leaf', projects: [{ name: 'Line', path: 'relative' }] }] },
    { groups: [{ name: 'Leaf', projects: [] }, { name: 'Leaf', projects: [] }] },
  ]) assert.throws(() => parseSettings(JSON.stringify({ groups: [], ...config })))
  assert.throws(() => parseSettings('{'), /not valid JSON/)
  assert.throws(() => parseSettings('{"groups":[{"name":"a","projects":[{"name":"b","path":"c"}]}]}'), /groups\[0\]\.projects\[0\]\.path/)
})

test('Configuration labels and paths reject text direction overrides', () => {
  const unsafe = 'Garden\u202eColors'
  for (const [name, path] of [[unsafe, '/example'], ['Plants', '/example/' + unsafe]]) {
    assert.throws(() => parseSettings(JSON.stringify({ groups: [{ name: 'Shop', projects: [{ name, path }] }] })))
  }
})
