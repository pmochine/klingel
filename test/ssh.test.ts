import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { readSettings } from '../src/config.ts'
import { readMachine, remotePath } from '../src/ssh.ts'
import { cli, start } from './helpers.ts'
import { fakeMachines } from './ssh-fake.ts'

const tricky = "a' b; echo unsafe > touched; $(echo bad) " + '`echo more`' + ' " *'

test('One non-interactive SSH session reads literal paths, including newlines, quotes and dashes', async t => {
  const { stub, calls, remote, isolate } = fakeMachines(t)
  isolate()
  stub('t3', `
    const args = process.argv.slice(2)
    require('node:fs').appendFileSync('arguments', JSON.stringify(args) + '\\n')
    console.log(JSON.stringify([{ threadId: 'red', status: 'running', title: 'Color',
      settled: false, snoozed: false, link: 'https://app.t3.codes/threads/paint/red' }], null, 2))
  `)
  const paths = [join(remote, 'sample', tricky), '~/space/' + tricky, '-oBad', 'first\nsecond', '~/café']
  for (const path of paths) mkdirSync(path.startsWith('/') ? path : join(remote, path.replace(/^~\//, '')), { recursive: true })
  const result = await readMachine('a@winter', paths)
  assert.equal(result.size, paths.length)
  for (const entry of result.values()) assert.ok(typeof entry === 'object' && entry.state === 'working')
  const [args] = calls()
  assert.equal(calls().length, 1)
  assert.deepEqual(args!.slice(-3), ['--', 'a@winter', 'sh -s'])
  for (const flag of ['-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oForwardAgent=no',
    '-oForwardX11=no', '-oClearAllForwardings=yes', '-oControlPath=none', '-oPermitLocalCommand=no', '-oRemoteCommand=none']) {
    assert.ok(args!.includes(flag), flag)
  }
  const commands = readFileSync(join(remote, 'arguments'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(commands, paths.map(path =>
    ['thread', 'list', '--project', path.startsWith('/') ? path : join(remote, path.replace(/^~\//, '')), '--json']))
  assert.equal(existsSync(join(remote, 'touched')), false)
  assert.throws(() => remotePath('a\0b'))
  await assert.rejects(readMachine('-oCommand', paths))
  assert.equal(calls().length, 1)
})

test('The remote t3 command inherits no extra pipes from the batch', async t => {
  const { bin, isolate } = fakeMachines(t)
  isolate()
  writeFileSync(join(bin, 't3'), `#!/bin/sh
if ( : >&3 ) 2>/dev/null || ( : >&4 ) 2>/dev/null; then exit 1; fi
printf '[]'
`, { mode: 0o700 })
  const result = await readMachine('winter', ['~/'])
  assert.equal(typeof result.get('~/'), 'object')
})

test('Untrusted output is bounded and individual failures never become empty chat lists', async t => {
  const { stub, isolate, remote } = fakeMachines(t)
  isolate()
  for (const name of ['new', 'large', 'invalid', 'fail', 'bad-id', 'ok']) mkdirSync(join(remote, name))
  assert.equal((await readMachine('winter', ['~/ok'])).get('~/ok'), 'missing')
  stub('t3', `
    const path = process.argv[5]
    if (path.endsWith('/new')) {
      console.error("No T3 Code project matches '" + path + "'. Pass a project id or a path inside a project.")
      process.exitCode = 1
    } else if (path.endsWith('/large')) console.log(' '.repeat(2100000) + '[]')
    else if (path.endsWith('/invalid')) console.log('not json')
    else if (path.endsWith('/fail')) { console.error('private error'); process.exitCode = 1 }
    else if (path.endsWith('/bad-id')) console.log(JSON.stringify([{threadId:'id\\u001b[1m',title:'Title',status:'idle',settled:false,snoozed:false}]))
    else console.log('[]')
  `)
  const replies = await readMachine('winter', ['~/new', '~/large', '~/invalid', '~/fail', '~/bad-id', '~/ok', '~/absent'])
  assert.equal(replies.get('~/absent'), 'disconnected')
  for (const path of ['~/large', '~/invalid', '~/fail', '~/bad-id']) assert.equal(replies.get(path), 'unreachable')
  for (const path of ['~/new', '~/ok']) assert.equal(typeof replies.get(path), 'object')
  for (const host of ['broken', 'offline']) await assert.rejects(readMachine(host, ['/ok']), { problem: 'unreachable' })
  for (const bad of ['Buffer.from([255])', '"K1\\0/x\\0[]\\0"','"K1\\0/x\\0[]\\0" + "0\\0end\\0extra"', '"x".repeat(9000000)']) {
    stub('ssh', 'process.stdout.write(' + bad + ')')
    await assert.rejects(readMachine('winter', ['/ok']), { problem: 'unreachable' })
  }
})

test('One huge SSH project cannot hide its neighbours, even if the cutoff splits a character', async t => {
  const { calls, stub, isolate, remote } = fakeMachines(t)
  isolate()
  const names = ['small', 'huge', 'waiting']
  for (const name of names) mkdirSync(join(remote, name))
  stub('t3', `
    if (process.argv[5].endsWith('huge')) console.log('🌊'.repeat(2250000))
    else console.log(JSON.stringify([{ threadId: 'color', title: 'Sale', status: 'idle',
      waitingForInput: true, settled: false, snoozed: false }]))
  `)
  const result = await readMachine('winter', names)
  assert.deepEqual([...result.values()].map(item => typeof item === 'string' ? item : item.state),
    ['needs_input', 'unreachable', 'needs_input'])
  assert.equal(calls().length, 1)
})

test('Remote init previews, discovers several roots together and preserves changes on a second scan', async t => {
  const { env, remote, file, configure, calls } = fakeMachines(t)
  const machines = [{ name: 'North', host: 'winter' }]
  configure({ machines, groups: [{ name: 'Local', projects: [{ name: 'Shop', path: '~/code/art/shop' }] }] })
  function repo(path: string) { mkdirSync(join(remote, path, '.git'), { recursive: true }) }
  for (const path of ['code/art/shop', 'code/art/shop/nested', 'code/vendor/test', 'code/.hidden',
    'code/other/a/b/c/deep', 'code/line\nbreak', 'code/erase\u001b[2J', '-more/' + tricky]) repo(path)
  symlinkSync(join(remote, 'code/art/shop'), join(remote, 'code/alias'))
  mkdirSync(join(remote, 'code/linked'))
  writeFileSync(join(remote, 'code/linked/.git'), 'worktree')
  const init = ['init', '--machine', 'North', '~/code', '--', '-more']
  const before = readFileSync(file, 'utf8')
  const preview = await cli(env, init)
  assert.equal(preview.code, 0, preview.stderr)
  assert.match(preview.stdout, /on North[\s\S]*shop[\s\S]*2 new projects[\s\S]*Preview only/)
  assert.equal(calls().length, 1)
  assert.equal(readFileSync(file, 'utf8'), before)
  const saved = await cli(env, [init[0]!, '--yes', ...init.slice(1)])
  assert.equal(saved.code, 0, saved.stderr)
  const projects = readSettings(file).settings.groups.flatMap(group => group.projects)
  assert.deepEqual(projects.filter(p => p.machine === 'North').map(p => p.path).sort(), ['~/-more/' + tricky, '~/code/art/shop'])
  for (const args of [['rename', 'shop', 'Sale'], ['move', 'Sale', 'Offers'], ['hide', 'Sale']]) {
    const result = await cli(env, [...args, '--machine', 'North'])
    assert.equal(result.code, 0, result.stderr)
  }
  const changed = readFileSync(file, 'utf8')
  const again = await cli(env, ['init', '--machine', 'North', '--yes'])
  assert.match(again.stdout, /Nothing new/)
  assert.equal(readFileSync(file, 'utf8'), changed)
  assert.equal(existsSync(join(remote, 'touched')), false)
  assert.notEqual((await cli(env, ['init', '--machine', 'North', tricky, '--yes'])).code, 0)
  assert.equal(existsSync(join(remote, 'touched')), false)
})

test('A remote scan cannot introduce local entries, escape its roots or print raw diagnostics', async t => {
  const { stub, env, configure, file } = fakeMachines(t)
  configure({ groups: [], machines: [{ name: 'North', host: 'winter' }] })
  const scan = (path: string) => {
    const text = ['K1', '/sample', '/code', 'repo', path, '1', 'stats', '0', '0', '0', '1', '0', 'end', ''].join('\0')
    stub('ssh', 'process.stdout.write(' + JSON.stringify(text) + ')')
    return cli(env, ['init', '--machine', 'North', '--yes', '/code'])
  }
  for (const path of ['/other/shop', '/code/../shop', '/code/.secret/shop', '/code/a/b/c/d/shop', 'relative']) {
    const result = await scan(path)
    assert.equal(result.code, 1)
    assert.match(result.stderr, /Cannot scan North/)
    assert.doesNotMatch(result.stderr, /shop/)
    assert.deepEqual(readSettings(file).settings.groups, [])
  }
  assert.equal((await scan('/code/shop')).code, 0)
  assert.equal(readSettings(file).settings.groups[0]?.projects[0]?.path, '/code/shop')
})

test('SSH ignores warnings, recognizes unknown folders and never turns a tool failure into quiet', async t => {
  const { stub, isolate, remote } = fakeMachines(t)
  isolate()
  const paths = ['Sale', 'Archive', 'Broken', 'Posters'].map(name => join(remote, name))
  for (const path of paths) mkdirSync(path)
  stub('t3', `
    console.error('Tool update available')
    const path = process.argv[5]
    if (path.endsWith('/Sale')) {
      console.log(JSON.stringify([{threadId:'sale', title:'Sale items too?', status:'idle', waitingForInput:true,
        settled:false, snoozed:false, link:'https://app.t3.codes/threads/store/sale'}]))
    } else if (path.endsWith('/Archive')) {
      console.error("No T3 Code project matches '/disk/archive'. Pass a project id or a path inside a project.")
      process.exitCode = 1
    } else if (path.endsWith('/Broken')) {
      console.log('[]')
      console.error('Could not read projects.')
      process.exitCode = 1
    } else console.log('[]')
  `)
  const rows = await readMachine('shop', paths)
  assert.deepEqual([...rows.values()].map(item => typeof item === 'string' ? item : item.state),
    ['needs_input', 'quiet', 'unreachable', 'quiet'])
})

test('Discovery identifies a missing remote command before save, and list explains the SSH PATH', async t => {
  const { env, remote, configure, file } = fakeMachines(t)
  mkdirSync(join(remote, 'Paint', 'Brushes', '.git'), { recursive: true })
  const setup = await cli(env, ['init', '--ssh', 'paint-box', '--yes', '~/Paint'])
  assert.equal(setup.code, 0)
  const { origin } = await start(t, env)
  configure({ ...readSettings(file).settings, port: Number(new URL(origin).port) })
  const list = await cli(env, ['list'])
  assert.equal(list.code, 0)
  assert.match(list.stdout, /t3.*SSH.*PATH/i)
  assert.doesNotMatch(list.stdout, /offline/)
  assert.match(setup.stderr, /t3.*SSH.*PATH[\s\S]*ssh paint-box t3 --version/i)
})

test('A requested remote symlink is a root, while nested symlinks are still skipped', async t => {
  const { env, remote, file } = fakeMachines(t)
  for (const name of ['Studio/Labels', 'Other/Hidden']) mkdirSync(join(remote, name, '.git'), { recursive: true })
  symlinkSync('Studio', join(remote, 'Shortcut'))
  symlinkSync('../Other', join(remote, 'Studio', 'Nested'))
  const setup = await cli(env, ['init', '--ssh', 'paint-box', '--yes', '~/Shortcut'])
  assert.equal(setup.code, 0, setup.stderr)
  const projects = readSettings(file).settings.groups.flatMap(group => group.projects)
  assert.deepEqual(projects.map(item => item.name), ['Labels'])
  assert.match((await cli(env, ['init', '--machine', 'Remote', '~/Shortcut', '--yes'])).stdout, /Nothing new/)
})

test('A saved SSH alias cannot be added twice under different names', async t => {
  const { env, remote, file, calls } = fakeMachines(t)
  mkdirSync(join(remote, 'Labels', '.git'), { recursive: true })
  const args = ['init', '--ssh', 'paint-box', '--yes', '~/Labels']
  assert.equal((await cli(env, args)).code, 0)
  const before = readFileSync(file, 'utf8')
  const duplicate = await cli(env, [...args, '--machine', 'Paint'])
  assert.equal(duplicate.code, 1)
  assert.match(duplicate.stderr, /already.*--machine Remote/i)
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.equal(calls().length, 1)
})

test('A local home expanded by the shell gets a hint before the SSH scan', async t => {
  const { env, folder } = fakeMachines(t)
  const result = await cli(env, ['init', '--ssh', 'paint-box', join(folder, 'Studio')])
  assert.match(result.stderr, /quote.*'~\/Studio'/i)
})

test('The same remote disk through a different root cannot reveal a hidden project', async t => {
  const { env, remote, file } = fakeMachines(t)
  mkdirSync(join(remote, 'Studio', 'Sales', 'Orders', '.git'), { recursive: true })
  symlinkSync('Studio', join(remote, 'Shortcut'))
  const setup = ['init', '--ssh', 'print-box', '--yes']
  assert.equal((await cli(env, [...setup, '~/Shortcut'])).code, 0)
  assert.equal((await cli(env, ['hide', 'Orders'])).code, 0)
  const hidden = readFileSync(file, 'utf8')
  const result = await cli(env, [...setup, '~/Studio'])
  assert.match(result.stdout, /Nothing new/)
  assert.equal(readFileSync(file, 'utf8'), hidden)
})
