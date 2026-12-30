import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import type { TestContext } from 'node:test'
import type { Settings } from '../src/config.ts'
import { configPath } from '../src/meta.ts'
import { home } from './helpers.ts'

// A separate process acts as the other machine. Only the test doubles are on its PATH.
export function fakeMachines(t: TestContext) {
  const local = home(t)
  const remote = join(local.folder, 'remote')
  const file = join(local.folder, relative(homedir(), configPath))
  const log = join(local.folder, 'calls')
  mkdirSync(remote)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(log, '')
  local.stub('ssh', `
    const fs = require('node:fs')
    const args = process.argv.slice(2)
    const host = args.at(-2)
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n')
    if (args.at(-1) !== 'sh -s' || process.env.SSH_ASKPASS_REQUIRE !== 'never') process.exit(1)
    if (host === 'offline') { console.error('private error'); process.exit(255) }
    if (host === 'slow') { setTimeout(() => process.exit(1), 30000); return }
    if (host === 'broken') { console.log('private output'); return }
    const home = ${JSON.stringify(remote)}
    const result = require('node:child_process').spawnSync('/bin/sh', ['-s'], {
      env: { ...process.env, HOME: home, REMOTE: host }, cwd: home, input: fs.readFileSync(0),
      timeout: 5000, maxBuffer: 10 * 1024 * 1024,
    })
    process.stdout.write(result.stdout)
    process.stderr.write(result.stderr)
    process.exitCode = result.status ?? 1
  `)
  function calls(): string[][] {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  }
  return {
    ...local, remote, file, calls,
    configure: (settings: Settings) => writeFileSync(file, JSON.stringify(settings)),
    // Direct module tests run in an isolated test process. Never use the system's ssh or t3.
    isolate() {
      const previous = process.env
      process.env = { ...local.env }
      t.after(() => { process.env = previous })
    },
  }
}
