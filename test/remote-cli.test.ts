import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { draftLink } from '../public/links.js'
import { command } from '../src/cli.ts'
import type { Settings } from '../src/config.ts'
import { headless, openLink } from '../src/open.ts'
import { cli, settled, start } from './helpers.ts'
import { fakeMachines } from './ssh-fake.ts'

const settings: Settings = {
  machines: [{ name: 'North', host: 'winter' }, { name: 'South', host: 'summer' }],
  groups: [{ name: 'Paper', projects: [
    { name: 'Shop', path: '~/sample/shop' },
    { name: 'Shop', machine: 'North', path: '~/sample/shop' },
    { name: 'Shop', machine: 'South', path: '~/sample/shop' },
    { name: 'Book', machine: 'North', path: '~/sample/book', t3: 'id:book' },
    { name: 'Blank', machine: 'North', path: '~/sample/blank' },
  ] }],
}

function prepare(local: string, remote: string) {
  for (const home of [local, remote]) for (const name of ['shop', 'book', 'blank']) {
    mkdirSync(join(home, 'sample', name), { recursive: true })
  }
}

const fixture = `
  if (process.argv[2] !== 'thread') {
    require('node:fs').writeFileSync(process.env.HOME + '/unexpected', 'error')
    process.exit(1)
  }
  const link = 'https://app.t3.codes/threads/' + (process.env.REMOTE || 'here') + '/'
  const row = { title: 'Color', status: 'idle', settled: false, snoozed: false }
  console.log(JSON.stringify(process.argv[5].endsWith('/sample/shop') ? [
    { ...row, threadId: 'old', link: link + 'old' },
    { ...row, threadId: 'red', link: link + 'red', waitingForInput: true },
  ] : []))
`

test('List and open share server results. A remote chat or draft opens by validated link only', async t => {
  const { stub, configure, env, calls, folder, remote, isolate } = fakeMachines(t)
  isolate()
  prepare(folder, remote)
  configure(settings)
  stub('t3', fixture)
  const { origin } = await start(t, env)
  const options = { settings: { ...structuredClone(settings), port: Number(new URL(origin).port) }, machine: 'North' }
  options.settings.groups[0]!.projects[0]!.path = join(folder, 'sample', 'shop')
  configure(options.settings)
  const { data } = await settled(origin)
  assert.equal(data.machines, true)
  const list = await cli(env, ['list', '--machine', 'north', '--json'])
  assert.equal(list.code, 0, list.stderr)
  assert.deepEqual(JSON.parse(list.stdout).map((row: { name: string }) => row.name), ['Shop', 'Book', 'Blank'])
  assert.match((await cli(env, ['list', 'Shop'])).stdout, /Shop · North · needs you[\s\S]*Shop · South · needs you/)
  const linked: string[] = []
  const open = async () => { throw new Error('local opener used') }
  const send = async (url: string) => { linked.push(url) }
  const action = { ...options, open, openLink: send }
  assert.match(await command('open', 'Shop', action), /Settings > Environments/)
  await command('open', 'Shop', { ...action, machine: 'South' })
  await command('open', 'Book', action)
  assert.deepEqual(linked, [
    't3code://threads/winter/red', 't3code://threads/summer/red',
    't3code://new/draft?environmentId=winter&projectId=id%3Abook',
  ])
  await assert.rejects(command('open', 'Blank', action), /No chat or draft link.*Settings > Environments/)
  await assert.rejects(command('open', 'Shop', { ...action, herdr: true }), /only available for local/)
  assert.match(await command('open', 'Shop', { ...options, linksOnly: true }), /laptop: t3code:\/\/threads\/winter\/red/)
  assert.match(await command('open', 'Shop', { ...options, machine: 'local', linksOnly: true }), /laptop: t3code:\/\/threads\/here\/red/)
  assert.equal(calls().length, 2)
  assert.ok(!existsSync(join(folder, 'unexpected')) && !existsSync(join(remote, 'unexpected')))
})

test('Without a running page a selected machine is read once and local data stays local', async t => {
  const { stub, configure, env, calls, isolate, folder, remote } = fakeMachines(t)
  prepare(folder, remote)
  configure({ groups: [] })
  stub('t3', fixture)
  // Use the address of a temporary demo so the CLI deliberately falls back to its own reads.
  const { origin } = await start(t, env, ['--demo'])
  const config = { ...settings, port: Number(new URL(origin).port) }
  configure(config)
  assert.match((await cli(env, ['list', '--machine', 'local'])).stdout, /Shop · needs you/)
  assert.equal(calls().length, 0)
  assert.match((await cli(env, ['list', '--machine', 'North'])).stdout, /Shop · North · needs you/)
  assert.equal(calls().length, 1)
  isolate()
  const links: string[] = []
  await command('open', 'Book', { settings: config, machine: 'North', openLink: async url => { links.push(url) } })
  assert.deepEqual(links, ['t3code://new/draft?environmentId=winter&projectId=id%3Abook'])
  assert.deepEqual(calls().map(args => args.at(-2)), ['winter', 'winter'])
  const book = await cli(env, ['list', 'Book', '--json'])
  assert.deepEqual(JSON.parse(book.stdout).map((row: { draft: string }) => row.draft), links)
  assert.equal(calls().length, 3)
})

test('Desktop dispatch uses one URI argument. Linux without a display does not need a window manager', async () => {
  assert.equal(headless('linux', {}), true)
  assert.equal(headless('linux', { WAYLAND_DISPLAY: 'sample' }), false)
  assert.equal(headless('linux', { DISPLAY: ':1' }), false)
  assert.equal(headless('darwin', {}), false)
  const calls: string[][] = []
  const exec = async (command: string, args: string[]) => { calls.push([command, ...args]); return '' }
  const link = 't3code://threads/sample/blue'
  for (const platform of ['darwin', 'linux'] as const) await openLink(link, { exec, platform })
  assert.deepEqual(calls, [['/usr/bin/open', link], ['xdg-open', link]])
  const draft = 't3code://new/draft?environmentId=ink&projectId=blue'
  assert.equal(draftLink(draft), draft)
  for (const invalid of [null, 'javascript:alert(1)', draft + '&prompt=go', draft + '#one', draft + '%0A',
    draft.replace('ink', '%ZZ'), draft.replace('ink', '%2e%2e'), draft.replace('blue', 'a%26b')]) {
    assert.equal(draftLink(invalid), null)
  }
})

test('A mixed list returns when local data is ready, even with a slow SSH read', async t => {
  const { env, folder, configure, stub } = fakeMachines(t)
  stub('t3', 'console.log("[]")')
  stub('ssh', 'setTimeout(() => process.exit(1), 1500)')
  const projects = [{ name: 'Cards', path: folder }, { name: 'Prints', path: '~/Prints', machine: 'North' }]
  for (const flags of [['--demo'], []]) {
    const { origin } = await start(t, env, flags)
    configure({ machines: settings.machines, groups: [{ name: 'Shop', projects }], port: Number(new URL(origin).port) })
    const answer = await cli(env, ['list'])
    assert.equal(answer.code, 0, answer.stderr)
    assert.match(answer.stdout, /Cards · quiet[\s\S]*Prints · North · unknown · checking/)
  }
})

test('A remote-only list gives a slow SSH reply its full budget, with or without the page running', async t => {
  const { env, remote, configure, stub } = fakeMachines(t)
  mkdirSync(join(remote, 'Prints'))
  stub('t3', `setTimeout(() => console.log('[]'), 2450)`)
  const projects = [{ name: 'Cards', path: '~/Prints', machine: 'North' }]
  for (const flags of [['--demo'], []]) {
    const { origin } = await start(t, env, flags)
    configure({ machines: settings.machines, groups: [{ name: 'Shop', projects }], port: Number(new URL(origin).port) })
    const answer = await cli(env, ['list', '--json'])
    assert.equal(answer.code, 0, answer.stderr)
    assert.equal(JSON.parse(answer.stdout)[0].state, 'quiet')
  }
})
