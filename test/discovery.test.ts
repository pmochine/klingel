import assert from 'node:assert/strict'
import processes from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { readSettings } from '../src/config.ts'
import { init } from '../src/init.ts'
import { findRepositories } from '../src/scan.ts'
import { cli, home, settled, start } from './helpers.ts'
import { fakeMachines } from './ssh-fake.ts'

function repository(root: string, name: string, days = 1) {
  const path = join(root, name)
  mkdirSync(join(path, '.git'), { recursive: true })
  const head = join(path, '.git', 'HEAD')
  writeFileSync(head, '')
  const date = new Date(Date.now() - days * 86_400_000)
  utimesSync(head, date, date)
  return path
}

for (const ssh of [false, true]) {
  test(`${ssh ? 'SSH' : 'Local'} scans continue past missing disks, explain limits and skip backups`, async t => {
    const { remote, folder, file, env, calls } = fakeMachines(t)
    const base = ssh ? remote : folder
    const here = ['Disk One', 'Disk Three']
    for (const root of here) repository(base, root + '/Studio/Photos')
    for (const backup of ['Time Machine Backups', 'Backups.backupdb', 'old.sparsebundle', 'archive.backup',
      'System Volume Information', 'System', 'Library', 'Applications', '.Trashes', 'private', '$RECYCLE.BIN']) {
      repository(base, 'Disk One/' + backup + '/Wrong')
    }
    repository(base, 'Disk Three/a/b/c/d/Beyond')
    repository(base, 'Disk Three/Quiet/Old', 300)
    const setup = ['init', ...(ssh ? ['--ssh', 'winter'] : []), '--yes']
    const missing = await cli(env, [...setup, 'Gone'])
    assert.equal(missing.code, 1)
    assert.match(missing.stderr, /Gone[\s\S]*Nothing changed/)
    assert.equal(existsSync(file), false)
    const args = [...setup, 'Disk One', 'Missing', 'Disk Three']
    const result = await cli(env, [...args, '--recent', '30'])
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stderr, /Searching/)
    assert.match(result.stderr, /Missing[\s\S]*Searched 2 of 3 requested folders/)
    assert.match(result.stderr, /depth 4.*--depth 8/)
    assert.match(result.stdout, /2 new projects/)
    assert.doesNotMatch(result.stdout, /Beyond|Wrong|Old/)
    const deeper = await cli(env, [...args, '--depth', '5'])
    assert.equal(deeper.code, 0, deeper.stderr)
    assert.match(deeper.stdout, /Beyond/)
    assert.match(deeper.stdout, /Old/)
    assert.doesNotMatch(deeper.stdout, /Wrong/)
    assert.equal(readSettings(file).settings.groups.flatMap(group => group.projects).length, 4)
    for (const depth of ['33', 'NaN', '1;exit']) assert.equal((await cli(env, [...args, '--depth', depth])).code, 1)
    assert.equal(calls().length, ssh ? 3 : 0)
  })
}

test('A bounded disk scan reports progress and the number of skipped subfolders', t => {
  const { folder } = home(t)
  for (let i = 0; i < 1010; i++) mkdirSync(join(folder, 'empty' + i))
  repository(folder, 'a/b/c/d/e')
  const progress: number[] = []
  const result = findRepositories(folder, 1005, 4, count => progress.push(count))
  assert.ok(progress.includes(1000))
  assert.equal(result.visited, 1005)
  assert.equal(result.truncated, true)
  assert.equal(result.clipped, 1)
})

test('The terminal can narrow a hundred projects by group or recent activity before confirmation', async t => {
  const { folder } = home(t)
  const code = join(folder, 'code')
  for (let i = 0; i < 105; i++) repository(code, (i < 100 ? 'Archive/' : 'Shop/') + i, i === 99 ? 1 : 100)
  for (const [choice, expected] of [['2', 5], ['recent 7', 1], ['', 0]] as const) {
    const file = join(folder, 'selection-' + expected)
    const answers = [choice, 'yes']
    const prompts: string[] = []
    const result = await init([code], {}, file, async question => {
      prompts.push(question)
      return answers.shift()!
    })
    assert.match(prompts[0]!, /groups.*recent/)
    assert.equal(result, expected > 0)
    const { settings } = readSettings(file)
    assert.equal(settings.groups.flatMap(item => item.projects).length, expected)
    assert.equal(settings.groups.length, expected ? 1 : 0)
    if (expected) assert.equal(settings.groups[0]!.name, expected === 5 ? 'Shop' : 'Archive')
    else assert.equal(existsSync(file), false)
  }
})

test('One command adds an SSH computer and starts with only its projects, without a local T3 command', async t => {
  const { env, remote, stub, calls, file } = fakeMachines(t)
  repository(remote, 'Projects/Shop/Store')
  const preview = await cli(env, ['init', '--ssh', 'winter', 'Projects'])
  assert.match(preview.stdout, /on Remote[\s\S]*Store[\s\S]*Preview only/)
  assert.equal(existsSync(file), false)
  stub('t3', `
    if (!process.env.REMOTE) process.exit(1)
    console.log("[]")
  `)
  const { origin, output } = await start(t, env, ['init', '--ssh', 'winter', 'Projects', '--yes', '--start'])
  const { data } = await settled(origin)
  assert.equal(data.groups.length, 1)
  assert.equal(data.groups[0].projects[0].machine, 'Remote')
  assert.doesNotMatch(JSON.stringify(data), /winter/)
  assert.equal(data.groups[0].projects[0].state, 'quiet')
  assert.doesNotMatch(output(), /Local projects are listed/)
  const saved = readFileSync(file, 'utf8')
  assert.equal((await cli(env, ['init', '--ssh', 'summer', '--machine', 'Remote', '--yes'])).code, 1)
  assert.equal((await cli(env, ['init', '--ssh=--bad', '--yes'])).code, 1)
  assert.equal(readFileSync(file, 'utf8'), saved)
  assert.equal(calls().length, 3)
})

test('An invalid or negative activity date cannot spoil a remote folder scan', async t => {
  const { remote, env, stub, file } = fakeMachines(t)
  for (const name of ['Old', 'Books']) mkdirSync(join(remote, 'Art', name, '.git'), { recursive: true })
  stub('stat', `
    const args = process.argv.slice(2)
    if (args[0] === '-c' && args[2] === '/') return console.log('100')
    if (args[0] !== '-c') return console.log('File system\\\\nunsupported option')
    if (args[2].endsWith('Old')) return console.log('-1')
    if (args[2].includes('/Books')) return console.log('100')
    process.exitCode = 1
  `)
  stub('ssh', `
    const fs = require('node:fs')
    const script = fs.readFileSync(0,'utf8').replaceAll('/usr/bin/stat', process.env.PATH + '/stat')
    const run = require('node:child_process').spawnSync('/bin/sh', ['-s'], {
      env:{ ...process.env, HOME: '/unmounted' }, input: script,
    })
    process.stdout.write(run.stdout)
    process.exitCode = run.status
  `)
  const result = await cli(env, ['init', '--ssh', 'paint-box', '--yes', join(remote, 'Art')])
  assert.equal(result.code, 0, result.stderr)
  assert.deepEqual(readSettings(file).settings.groups[0]!.projects.map(item => item.name), ['Books', 'Old'])
})

test('SSH discovery has a longer deadline and names a timed-out scan separately from access errors', async t => {
  const { file, isolate } = fakeMachines(t)
  isolate()
  let budget = 0
  const mock = t.mock.method(processes, 'execFile', (program: string, _args: string[],
    options: { timeout: number }, callback: (...args: unknown[]) => void) => {
    assert.equal(program, 'ssh')
    budget = options.timeout
    callback({ killed: true, signal: 'SIGKILL', code: null }, Buffer.alloc(0), Buffer.alloc(0))
    return {}
  })
  syncBuiltinESMExports()
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports() })
  await assert.rejects(init(['Books'], { ssh: 'paint-box', yes: true }, file), /scan.*timed out.*narrower folder/i)
  assert.ok(budget > 12_000 && budget <= 60_000)
  assert.equal(existsSync(file), false)
})
