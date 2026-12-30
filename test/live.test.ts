import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { watched } from '../src/live.ts'
import { fakeMachines } from './ssh-fake.ts'

test('An unchanged first read keeps its original overview and editor revision', async t => {
  const { configure, file } = fakeMachines(t)
  configure({ groups: [] })
  const live = watched(file, () => {})
  const first = live()
  assert.equal(await live.current(), first)
  configure({ groups: [{ name: 'Books', projects: [] }] })
  assert.notEqual(await live.current(), first)
})

test('Reload stops queued local reads and preserves the single active SSH batch for a rename', async t => {
  const { configure, stub, isolate, folder, remote, file, calls } = fakeMachines(t)
  isolate()
  const log = join(folder, 'reads')
  const projects = Array.from({ length: 10 }, (_, n) => ({ name: 'Print ' + n, path: join(folder, 'Print' + n) }))
  for (const project of projects) mkdirSync(project.path)
  mkdirSync(join(remote, 'Paper'))
  const machines = [{ name: 'Studio', host: 'paint-box' }]
  const project = { name: 'Paper', path: '~/Paper', machine: 'Studio' }
  configure({ machines, groups: [{ name: 'Books', projects: [...projects, project] }] })
  stub('t3', `
    if (!process.env.REMOTE) require('node:fs').appendFileSync(${JSON.stringify(log)}, 'l')
    setTimeout(() => console.log('[]'), 450)
  `)
  const live = watched(file, () => {})
  const old = await live.current()
  const first = old.overview.refresh()
  for (let i = 0; i < 80 && !calls().length; i++) await delay(15)
  project.name = 'Paper and cards'
  configure({ machines, groups: [{ name: 'Shop', projects: [project] }] })
  const updated = await live.current()
  await Promise.all([first, updated.overview.refresh()])
  assert.equal(calls().length, 1)
  assert.equal(updated.overview.snapshot().groups[0]!.projects[0]!.state, 'quiet')
  assert.ok(readFileSync(log, 'utf8').length <= 3, 'old overview should not start new local reads')
  updated.overview.stop()
})
