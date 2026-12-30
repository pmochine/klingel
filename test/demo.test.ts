import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { configPath } from '../src/meta.ts'
import { home, settled, start } from './helpers.ts'

test('The demo shows invented projects and touches neither T3 nor the configuration', async t => {
  const { folder, env, stub } = home(t)
  const marker = join(folder, 'called')
  for (const name of ['t3', 'herdr', 'cmux', 'ssh']) stub(name, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`)
  const file = join(folder, relative(homedir(), configPath))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '{ not even valid')
  const { origin } = await start(t, env, ['--demo'])
  const { data } = await settled(origin)
  assert.equal(data.demo, true)
  const projects = data.groups.flatMap((group: { projects: { state: string }[] }) => group.projects)
  assert.equal(projects.length, 13)
  assert.equal(projects.filter((project: { state: string }) => project.state === 'needs_input').length, 1)
  assert.equal(projects[0].name, 'Online shop')
  assert.equal(projects[0].threads.length, 1)
  assert.equal(projects[0].threads[0].title, 'Weekend discount')
  for (const state of ['needs_input', 'working', 'to_review', 'quiet']) {
    assert.ok(projects.some((project: { state: string }) => project.state === state), state)
  }
  const response = await fetch(origin + '/api/open', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: projects[0].id, target: 't3' }),
  })
  assert.equal(response.status, 403)
  const before = await (await fetch(origin + '/api/names')).json()
  const project = before.groups[0].projects[0]
  const edit = await fetch(origin + '/api/names', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Edit-Token': before.token },
    body: JSON.stringify({ revision: before.revision, id: project.id, name: 'Cloud' }),
  })
  assert.equal(edit.status, 200)
  const after = await settled(origin)
  assert.equal(after.data.groups[0].projects[0].name, 'Cloud')
  assert.deepEqual(after.data.groups[0].projects[0].threads, data.groups[0].projects[0].threads)
  const again = await start(t, env, ['--demo'])
  assert.equal((await settled(again.origin)).data.groups[0].projects[0].name, project.name)
  assert.equal(readFileSync(file, 'utf8'), '{ not even valid')
  assert.equal(existsSync(marker), false)
})
