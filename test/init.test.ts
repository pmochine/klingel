import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSettings, readSettings, type Settings } from '../src/config.ts'
import { findRepositories, plan, saveSettings } from '../src/init.ts'
import { configPath } from '../src/meta.ts'
import { homedir } from 'node:os'
import { relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cli, home } from './helpers.ts'

function repository(folder: string) {
  mkdirSync(join(folder, '.git'), { recursive: true })
  return folder
}

test('The scan skips worktrees, node_modules, hidden folders, symlinks and deep nesting', t => {
  const { folder } = home(t)
  const code = join(folder, 'code')
  const shop = repository(join(code, 'work', 'shop'))
  repository(join(shop, 'inner'))
  repository(join(code, 'node_modules', 'dependency'))
  repository(join(code, '.cache', 'clone'))
  repository(join(code, 'worktrees', 'branch'))
  mkdirSync(join(code, 'work', 'linked'))
  writeFileSync(join(code, 'work', 'linked', '.git'), 'gitdir: elsewhere')
  repository(join(code, 'a', 'b', 'c', 'd', 'too-deep'))
  const edge = repository(join(code, 'a', 'b', 'c', 'edge'))
  symlinkSync(shop, join(code, 'work', 'again'))
  assert.deepEqual(findRepositories(code).repositories, [edge, shop])
  assert.equal(findRepositories(code, 2).truncated, true)
})

test('Planning only adds, keeps hand work and separates folders with the same name', () => {
  const settings = { note: 'keep', groups: [
    { name: 'clients', order: 2, projects: [{ name: 'Mine', path: '/one/clients/site', hidden: true }] },
  ] } as Settings
  const found = ['/one/clients/site', '/one/clients/shop', '/two/clients/app']
  const { draft, additions } = plan(settings, found)
  assert.deepEqual(additions.map(item => item.group + '/' + item.name), ['clients/shop', 'two clients/app'])
  assert.deepEqual(draft.groups[0]?.projects[0], settings.groups[0]?.projects[0])
  assert.equal((draft as Settings & { note: string }).note, 'keep')
  assert.equal(settings.groups[0]?.projects.length, 1)
  assert.deepEqual(plan(draft, found).additions, [])
})

test('Matching trees on different machines share a group but remain distinct projects', () => {
  const local = { name: 'Shop', path: '~/code/Business/Shop' }
  const settings = { machines: [{ name: 'North', host: 'winter' }], groups: [{ name: 'Business', projects: [local] }] }
  const remote = { machine: 'North', home: '/sample' }
  const found = ['/sample/code/Business/Shop']
  const first = plan(settings, found, remote)
  assert.equal(first.draft.groups.length, 1)
  assert.deepEqual(first.draft.groups[0]!.projects, [local, { ...local, machine: 'North' }])
  assert.deepEqual(plan(first.draft, found, remote).additions, [])
  const other = plan({ ...settings, groups: [{ ...settings.groups[0]!, hidden: true }] }, found, remote)
  assert.equal(other.draft.groups.length, 2)
  assert.ok(!other.draft.groups[1]!.hidden)
})

test('Saving is atomic, private and never overwrites a changed or new file', t => {
  const { folder } = home(t)
  const directory = join(folder, 'settings')
  const file = join(directory, 'config.json')
  const settings: Settings = { groups: [{ name: 'Test', projects: [] }] }
  saveSettings(file, null, settings)
  const saved = readSettings(file)
  assert.deepEqual(saved.settings, settings)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.throws(() => saveSettings(file, null, { groups: [] }))
  writeFileSync(file, '{"groups":[]}')
  assert.throws(() => saveSettings(file, saved.raw, settings))
  assert.equal(readFileSync(file, 'utf8'), '{"groups":[]}')
  assert.deepEqual(readdirSync(directory), ['config.json'])
})

test('init previews without a terminal, writes with --yes and only adds afterwards', async t => {
  const { folder, env } = home(t)
  const file = join(folder, relative(homedir(), configPath))
  repository(join(folder, 'code', 'work', 'shop'))
  const preview = await cli(env, ['init', 'code'])
  assert.equal(preview.code, 0, preview.stderr)
  assert.match(preview.stdout, /\+ shop  \(~\/code\/work\/shop\)[\s\S]*Preview only/)
  assert.match(preview.stdout, /Suggested group and project names[\s\S]*work\n  \+ shop[\s\S]*Settings > Projects and groups[\s\S]*rename[\s\S]*Preview only/)
  assert.equal(existsSync(file), false)
  assert.equal((await cli(env, ['init', 'code', '--yes'])).code, 0)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(parseSettings(readFileSync(file, 'utf8')).groups[0]?.projects[0]?.path, '~/code/work/shop')
  const saved = readFileSync(file, 'utf8')
  assert.match((await cli(env, ['init', 'code', '--yes'])).stdout, /Nothing new/)
  assert.equal(readFileSync(file, 'utf8'), saved)
  repository(join(folder, 'code', 'work', 'blog'))
  assert.equal((await cli(env, ['init', 'code', '--yes'])).code, 0)
  assert.deepEqual(parseSettings(readFileSync(file, 'utf8')).groups[0]?.projects.map(p => p.name), ['shop', 'blog'])

  writeFileSync(file, '{ broken')
  const broken = await cli(env, ['init', 'code', '--yes'])
  assert.equal(broken.code, 1)
  assert.match(broken.stderr, /Invalid configuration/)
  assert.equal(readFileSync(file, 'utf8'), '{ broken')
  assert.equal((await cli(env, ['init', 'nowhere'])).code, 1)
})

test('A renamed or hidden project stays the same through a symlink, its target and a second alias', async t => {
  const { folder, env } = home(t)
  const file = join(folder, relative(homedir(), configPath))
  const drive = join(folder, 'Disk', 'Studio')
  for (const name of ['Catalog', 'Old']) repository(join(drive, name))
  for (const name of ['Work', 'Link']) symlinkSync(drive, join(folder, name))
  const settings = { groups: [{ name: 'Prints', initName: 'Work', projects: [
    { name: 'Books', path: '~/Work/Catalog' }, { name: 'Private', path: '~/Work/Old', hidden: true },
  ] }] }
  saveSettings(file, null, settings)
  const again = await cli(env, ['init', 'Work', 'Disk/Studio', 'Link', '--yes'])
  assert.equal(again.code, 0)
  assert.deepEqual(readSettings(file).settings, settings)
  repository(join(drive, 'Paper'))
  const extra = await cli(env, ['init', 'Link', 'Work', '--yes'])
  assert.match(extra.stdout, /1 new project /)
  assert.deepEqual(readSettings(file).settings.groups.flatMap(group => group.projects.map(p => p.name)),
    ['Books', 'Private', 'Paper'])
})

test('When a drive sleeps, init adds new projects and keeps resolved aliases hidden', async t => {
  const { folder, env } = home(t)
  const file = join(folder, relative(homedir(), configPath))
  const hook = join(folder, 'sleep.mjs')
  writeFileSync(hook, `
    import fs from 'node:fs/promises'
    import { syncBuiltinESMExports } from 'node:module'
    const resolve = fs.realpath
    fs.realpath = path => path.endsWith('/Cold') ? new Promise(() => setTimeout(() => {}, 60_000)) : resolve(path)
    syncBuiltinESMExports()
  `)
  repository(join(folder, 'Studio', 'Posters'))
  repository(join(folder, 'Studio', 'Cards'))
  symlinkSync('Studio', join(folder, 'Alias'))
  const saved = [{ name: 'Archive', path: '~/Cold' }, { name: 'Old', path: '~/Alias/Cards', hidden: true }]
  saveSettings(file, null, { groups: [{ name: 'Art', projects: saved }] })
  const result = await cli({ ...env, NODE_OPTIONS: '--import=' + pathToFileURL(hook) }, ['init', '--yes', 'Studio'])
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stderr, /timed out.*path/i)
  const entries = readSettings(file).settings.groups.flatMap(group => group.projects)
  assert.deepEqual(entries, [...saved, { name: 'Posters', path: '~/Studio/Posters' }])
})

test('Automatic groups keep case variants distinct without ambiguous CLI names or path separators', () => {
  const sources = ['/one/Shop/Sale', '/two/shop/Cards', '/three/Shop/Prints', '/Shop/Art']
  const { draft } = plan({ groups: [] }, sources)
  const names = draft.groups.map(group => group.name.toLowerCase())
  assert.equal(new Set(names).size, sources.length)
  assert.ok(names.every(name => !name.includes('/')))
  assert.deepEqual(plan(draft, sources).additions, [])
})

test('An abandoned temporary file from the same PID cannot block later atomic writes', t => {
  const { folder } = home(t)
  const file = join(folder, 'catalog')
  const old = `${file}.${process.pid}.tmp`
  writeFileSync(old, 'unrelated')
  saveSettings(file, null, { groups: [] })
  saveSettings(file, readSettings(file).raw, { groups: [{ name: 'Sale', projects: [] }] })
  assert.equal(readSettings(file).settings.groups[0]!.name, 'Sale')
  assert.equal(readFileSync(old, 'utf8'), 'unrelated')
})
