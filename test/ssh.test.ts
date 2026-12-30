import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { readSettings } from '../src/config.ts'
import { readMachine, remotePath } from '../src/ssh.ts'
import { cli } from './helpers.ts'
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
    '-oForwardX11=no', '-oClearAllForwardings=yes', '-oControlPath=none', '-oPermitLocalCommand=no']) {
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
  for (const path of ['/other/shop', '/code/../shop', '/code/.secret/shop', '/code/a/b/c/d/shop', 'relative']) {
    const text = ['K1', '/sample', 'repo', path, 'stats', '0', '0', 'end', ''].join('\0')
    stub('ssh', 'process.stdout.write(' + JSON.stringify(text) + ')')
    const result = await cli(env, ['init', '--machine', 'North', '--yes', '/code'])
    assert.equal(result.code, 1)
    assert.match(result.stderr, /Cannot scan North/)
    assert.doesNotMatch(result.stderr, /shop/)
    assert.deepEqual(readSettings(file).settings.groups, [])
  }
})
