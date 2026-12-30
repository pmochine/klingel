import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { serviceLabel } from '../src/meta.ts'
import { agent, findProgram, install, uninstall, type Service } from '../src/service.ts'
import { home } from './helpers.ts'

// launchctl is always a stand-in here. No test touches the real one.
function service(folder: string, calls: string[][]): Service {
  return {
    home: folder, platform: 'darwin', uid: 501, node: '/opt/node/bin/node', script: '/sample/One & Two/dist/main.js', searchPath: '',
    launchctl: async args => {
      calls.push(args)
      return args[0] === 'print' ? 113 : 0
    },
  }
}

test('The agent uses absolute paths, restarts after a crash and escapes XML', async t => {
  const { folder } = home(t)
  const calls: string[][] = []
  const spec = agent(service(folder, calls), [])
  assert.equal(spec.Label, serviceLabel)
  assert.deepEqual(spec.KeepAlive, { SuccessfulExit: false })
  assert.equal(spec.EnvironmentVariables.PATH, '/opt/node/bin:/usr/bin:/bin:/usr/sbin:/sbin')
  const file = await install(service(folder, calls))
  assert.equal(file, join(folder, 'Library/LaunchAgents', serviceLabel + '.plist'))
  assert.match(readFileSync(file, 'utf8'), /One &amp; Two/)
  assert.deepEqual(calls.map(args => args[0]), ['bootout', 'print', 'bootstrap'])
  if (process.platform === 'darwin') {
    const json = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' })
    assert.deepEqual(JSON.parse(json), spec)
  }
  await uninstall(service(folder, calls))
  assert.equal(existsSync(file), false)
})

test('Program lookup skips searchable directories with the same name', t => {
  const { folder, bin, stub } = home(t)
  mkdirSync(join(folder, 't3'))
  stub('t3', '')
  assert.equal(findProgram('t3', folder + ':' + bin), join(bin, 't3'))
})

test('A failed bootstrap leaves no new login file and preserves a previous one', async t => {
  const { folder } = home(t)
  const spec = service(folder, [])
  const target = join(folder, 'Library/LaunchAgents', serviceLabel + '.plist')
  const broken = { ...spec, script: '/sample/new.js', launchctl: async ([action]: string[]) => action === 'bootstrap' ? 1 : 113 }
  await assert.rejects(install(broken), /could not load/)
  assert.equal(existsSync(target), false)
  const previous = readFileSync(await install(spec), 'utf8')
  await assert.rejects(install(broken), /could not load/)
  assert.equal(readFileSync(target, 'utf8'), previous)
})

test('No service on Linux or from the temporary npx cache', async t => {
  const { folder } = home(t)
  const calls: string[][] = []
  await assert.rejects(install({ ...service(folder, calls), platform: 'linux' }), /macOS/)
  await assert.rejects(install({ ...service(folder, calls), script: '/sample/_npx/1a/dist/main.js' }), /npm install -g/)
  assert.equal(calls.length, 0)
})

test('The login service explains how to view linked machines without taking its port', async t => {
  const { folder } = home(t)
  const messages: string[] = []
  t.mock.method(console, 'error', (text: string) => messages.push(text))
  await install(service(folder, []), { groups: [], machines: [{ name: 'Books', via: 't3', environment: 'paper' }] })
  assert.match(messages.join(' '), /cannot sign in.*SSH.*--port 0/)
})
