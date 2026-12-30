import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import test from 'node:test'
import { catalog, readSettings } from '../src/config.ts'
import { updateEntry } from '../src/manage.ts'
import { configPath } from '../src/meta.ts'
import { cli, home } from './helpers.ts'

const config = (folder: string) => join(folder, relative(homedir(), configPath))

test('An empty display name restores the folder or the original name of a mixed group', () => {
  const project = { name: 'Cloud', path: '~/code/paper/cloud-kit' }
  const group = { name: 'Business', projects: [project] }
  const mixed = { name: 'Mixed', projects: [{ name: 'West', path: '/west/a' }, { name: 'East', path: '/east/b' }] }
  const empty = { name: 'New', projects: [] }
  const settings = { groups: [group, mixed, empty] }
  for (const item of settings.groups) {
    updateEntry(settings, { group: item }, { name: 'Another' })
    updateEntry(settings, { group: item }, { name: 'Again' })
    updateEntry(settings, { group: item }, { name: '' })
  }
  assert.deepEqual(settings.groups.map(item => item.name), ['paper', 'Mixed', 'New'])
  updateEntry(settings, { group, project }, { name: '', target: empty, hidden: true })
  assert.deepEqual(empty.projects, [{ name: 'cloud-kit', path: '~/code/paper/cloud-kit', hidden: true }])
  assert.deepEqual(group.projects, [])
})

test('Rename, move, hide and show survive init, including new siblings and custom fields', async t => {
  const { env, folder } = home(t)
  const file = config(folder)
  const run = async (...args: string[]) => {
    const result = await cli(env, args)
    assert.equal(result.code, 0, result.stderr)
    return result.stdout.trim()
  }
  for (const name of ['press', 'ink', 'type']) mkdirSync(join(folder, 'code/shop', name, '.git'), { recursive: true })
  await run('init', 'code', '--yes')
  const { settings } = readSettings(file)
  const extra = { order: 2, t3: 'ink-1', workspace: 'A', note: 'keep' }
  Object.assign(settings.groups[0]!.projects[0]!, extra)
  writeFileSync(file, JSON.stringify({ ...settings, other: true }))
  await run('rename', 'INK', 'Blue ink')
  await run('rename', '--group', 'shop', 'Print shop')
  await run('move', 'Blue ink', 'Color')
  await run('move', 'type', 'color')
  await run('hide', 'Blue ink')
  mkdirSync(join(folder, 'code/shop/paper/.git'), { recursive: true })
  await run('init', 'code', '--yes')
  const { raw, settings: edited } = readSettings(file)
  assert.equal(edited.groups.length, 2)
  assert.equal(edited.groups[0]?.name, 'Print shop')
  assert.deepEqual(edited.groups[0]?.projects.map(p => p.name), ['press', 'paper'])
  assert.deepEqual(edited.groups[1]?.projects[0], { name: 'Blue ink', path: '~/code/shop/ink', hidden: true, ...extra })
  assert.equal(JSON.parse(raw!).other, true)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  await run('hide', 'Color')
  assert.equal(catalog(readSettings(file).settings).length, 1)
  await run('show', 'Color')
  assert.equal(catalog(readSettings(file).settings)[1]?.projects.length, 1)
  await run('show', 'Blue ink')
  assert.equal(await run('path', 'Blue ink'), join(folder, 'code/shop/ink'))
  assert.match(await run('init', 'code', '--yes'), /Nothing new/)
})

test('Ambiguous, missing, invalid and conflicting names leave the file alone', async t => {
  const { folder, env } = home(t)
  const file = config(folder)
  mkdirSync(dirname(file), { recursive: true })
  const raw = JSON.stringify({ groups: ['East', 'West'].map(name => ({
    name, projects: [{ name: 'Leaf', path: '/sample/' + name, hidden: name === 'West' }],
  })) })
  writeFileSync(file, raw)
  for (const args of [['hide', 'leaf'], ['rename', 'leaf', 'New'], ['move', 'Leaf', 'North'], ['show', 'leaf']]) {
    const result = await cli(env, args)
    assert.equal(result.code, 1)
    assert.match(result.stderr, /Several matches.*East\/Leaf.*West\/Leaf/)
  }
  for (const args of [['move', 'East/Leaf', ' '], ['rename', 'East/Leaf', ''], ['rename', 'East/Leaf', 'a\nb'],
    ['hide', ''], ['show', 'unknown'], ['rename', '--group', 'East', 'west'], ['edit', 'extra'], ['move', '--group', 'East', 'West']]) {
    assert.notEqual((await cli(env, args)).code, 0)
  }
  assert.equal(readFileSync(file, 'utf8'), raw)
  assert.equal((await cli(env, ['rename', 'East/Leaf', 'Café'])).code, 0)
  assert.equal((await cli(env, ['hide', 'Cafe\u0301'])).code, 0)
  assert.equal((await cli(env, ['show', '/sample/West'])).code, 0)
  assert.deepEqual(catalog(readSettings(file).settings).map(g => g.projects.length), [0, 1])
  const link = join(folder, 'linked.json')
  writeFileSync(link, raw)
  // Reuse the same configuration through a symlink.
  const second = home(t)
  mkdirSync(dirname(config(second.folder)), { recursive: true })
  symlinkSync(link, config(second.folder))
  assert.match((await cli(second.env, ['hide', 'East/Leaf'])).stderr, /link/)
  assert.equal(readFileSync(link, 'utf8'), raw)
})

test('edit prints the path and invokes the chosen editor directly, even to repair invalid JSON', async t => {
  const { folder, env, stub, bin } = home(t)
  const file = config(folder)
  assert.equal((await cli(env, ['edit'])).stdout.trim(), file)
  assert.equal(existsSync(file), false)
  const capture = join(folder, 'args')
  stub('ink pen', `require('node:fs').writeFileSync(${JSON.stringify(capture)}, JSON.stringify(process.argv.slice(2)))`)
  const editor = join(bin, 'ink pen')
  const visual = await cli({ ...env, VISUAL: `"${editor}" --wait "one two" '$HOME' ; echo test`, EDITOR: 'absent' }, ['edit'])
  assert.equal(visual.code, 0, visual.stderr)
  assert.equal(visual.stdout.trim(), file)
  assert.deepEqual(JSON.parse(readFileSync(capture, 'utf8')), ['--wait', 'one two', '$HOME', ';', 'echo', 'test', file])
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(readSettings(file).settings, { groups: [] })
  writeFileSync(file, '{broken')
  assert.equal((await cli({ ...env, EDITOR: editor }, ['edit'])).code, 0)
  assert.deepEqual(JSON.parse(readFileSync(capture, 'utf8')), [file])
  assert.equal(readFileSync(file, 'utf8'), '{broken')
  assert.equal((await cli({ ...env, EDITOR: 'missing' }, ['edit'])).code, 1)
})

test('The exact spelling resolves a move in an older file with case-only groups', async t => {
  const { folder, env } = home(t)
  const file = config(folder)
  mkdirSync(dirname(file), { recursive: true })
  const groups = [{ name: 'Print', projects: [{ name: 'Poster', path: '~/Print/Poster' }] }, { name: 'print', projects: [] }]
  writeFileSync(file, JSON.stringify({ groups }))
  assert.equal((await cli(env, ['move', 'Poster', 'PRINT'])).code, 1)
  assert.equal((await cli(env, ['move', 'Poster', 'print'])).code, 0)
  assert.equal(readSettings(file).settings.groups[1]!.projects[0]?.name, 'Poster')
})
