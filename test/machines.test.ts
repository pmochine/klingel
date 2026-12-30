import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import test from 'node:test'
import { collect } from '../src/cli.ts'
import { catalog, parseSettings, readSettings, sshHost, type Settings } from '../src/config.ts'
import { configPath } from '../src/meta.ts'
import { names } from '../src/names.ts'
import { createOverview, projectId } from '../src/overview.ts'
import { projectPath } from '../src/paths.ts'
import { cli, home } from './helpers.ts'

const machines = [{ name: 'North', host: 'winter' }, { name: 'South', host: 'summer' }]
const path = '/sample/art/print'
const settings: Settings = {
  machines, herdr: true, groups: [
    { name: 'Paper', session: 'art', open: 'herdr', projects: [
      { name: 'Print', path }, { name: 'Print', path, machine: 'North' },
      { name: 'Print', path, machine: 'South' }, { name: 'Alias', path: path + '/', machine: 'South' },
    ] },
  ],
}

test('SSH destinations are single aliases, not options, shell expressions, URLs or extra arguments', () => {
  for (const host of ['loft', 'user@loft', 'one-two_3.example.test', '192.0.2.1', 'user@2001:db8::1']) assert.ok(sshHost(host))
  for (const host of ['', '-V', '-oProxyCommand=echo', 'a@-q', 'a b', 'a\n', 'a@b@c', 'a\t-b', 'a:22',
    'host;echo', 'user@', 'ssh://other', 'a$(echo)', 'a%h', 'a#b', 'a|b', 'a'.repeat(256), null, 2]) {
    assert.equal(sshHost(host), false)
    assert.throws(() => parseSettings(JSON.stringify({ groups: [], machines: [{ name: 'Desk', host }] })))
  }
  for (const value of [
    { machines: {} }, { machines: [...machines, { name: 'north', host: 'west' }] },
    { machines: [{ name: 'local', host: 'local' }] }, { machines: [{ name: 'A', host: 'a', environment: 'a&other=x' }] },
    { groups: [{ name: 'Test', projects: [{ name: 'Book', path, machine: 'Missing' }] }] },
  ]) assert.throws(() => parseSettings(JSON.stringify({ groups: [], ...value })))
})

test('Matching paths on different machines have distinct IDs, edit targets and visibility', () => {
  const groups = catalog(settings)
  const [local, north, south] = groups[0]!.projects
  assert.equal(groups[0]!.projects.length, 3)
  assert.equal(local?.session, 'art')
  assert.equal(north?.session, undefined)
  assert.equal(south?.opens, 't3')
  assert.equal(projectPath('~/code/a/', 'North'), '~/code/a')
  const overview = createOverview(groups)
  const rows = collect(settings, overview.snapshot())
  assert.deepEqual(rows.map(row => row.path), [path, path, path])
  assert.equal(new Set(rows.map(row => row.id)).size, 3)
  assert.equal(rows[0]?.id, projectId(path))
  assert.equal(rows[1]?.id, projectId(path, 'North'))
  assert.equal(overview.locate(rows[2]!.id), null)
  const editor = names(settings, 'sample').groups[0]!.projects
  assert.deepEqual(editor.slice(0, 3).map(item => item.viewId), rows.map(item => item.id))
  assert.deepEqual(editor.slice(0, 3).map(item => item.machine), [null, 'North', 'South'])
  assert.doesNotMatch(JSON.stringify(editor), /winter|summer|sample\/art/)
  const hidden = structuredClone(settings)
  hidden.groups[0]!.projects[3]!.hidden = true
  assert.deepEqual(catalog(hidden)[0]?.projects.map(item => item.machine?.name), [undefined, 'North'])
})

test('Help shows usable examples of the machine option and separates descriptions', async t => {
  const { env } = home(t)
  const { stdout } = await cli(env, ['--help'])
  assert.match(stdout, /\[--yes\]\s+find Git repositories/)
  assert.match(stdout, /list --machine Workshop/)
  assert.doesNotMatch(stdout, /^ +\w+ --machine/m)
})

test('The CLI resolves machine selectors before renaming, moving or hiding equal names', async t => {
  const { env, folder } = home(t)
  const file = join(folder, relative(homedir(), configPath))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(settings))
  for (const action of ['path', 'open', 'hide']) {
    assert.match((await cli(env, [action, 'Print'])).stderr, /Several.*--machine local.*--machine North.*--machine South/)
  }
  const run = async (...args: string[]) => {
    const result = await cli(env, args)
    assert.equal(result.code, 0, result.stderr)
    return result.stdout.trim()
  }
  assert.equal(await run('path', '--machine', 'local', 'Paper/Print'), path)
  assert.equal(await run('path', '--machine', 'north', 'Print'), path)
  await run('hide', '--machine', 'South', 'Print')
  await run('rename', '--machine', 'North', 'Print', 'Poster')
  await run('move', '--machine', 'North', 'Poster', 'Wall')
  const current = readSettings(file).settings
  assert.equal(current.groups[1]!.projects[0]?.machine, 'North')
  assert.deepEqual(catalog(current)[0]!.projects.map(item => item.machine?.name), [undefined])
  await run('show', 'Print', '--machine', 'south')
  assert.equal(catalog(readSettings(file).settings)[0]!.projects.length, 2)
  assert.notEqual((await cli(env, ['hide', '--machine', 'West', 'Print'])).code, 0)
})
