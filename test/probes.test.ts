import assert from 'node:assert/strict'
import processes from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import test, { type TestContext } from 'node:test'
import { folderAvailable } from '../src/disk.ts'

// A sleeping kernel mount cannot be reproduced reliably with a real directory.
// Model the process boundary, including the time between kill and close.
function probes(t: TestContext, start: (child: EventEmitter, program: string, path: string) => void) {
  const mock = t.mock.method(processes, 'spawn', (program: string, args: string[]) => {
    const child = Object.assign(new EventEmitter(), { kill() {}, unref() {} })
    queueMicrotask(() => start(child, program, args[1]!))
    return child
  })
  syncBuiltinESMExports()
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports() })
  t.mock.timers.enable({ apis: ['setTimeout'] })
}

test('A probe stuck after SIGKILL costs one slot until close, even after 24 polls', async t => {
  let stuck: EventEmitter | undefined
  let starts = 0
  probes(t, (child, _, path) => {
    if (path === '/mnt/Blue' && !stuck) { stuck = child; starts++ }
    else if (path === '/mnt/Blue') starts++
    else child.emit('close', 0)
  })
  for (let i = 0; i < 24; i++) {
    const result = folderAvailable('/mnt/Blue')
    await Promise.resolve()
    t.mock.timers.tick(2_000)
    assert.equal(await result, false)
  }
  assert.equal(await folderAvailable('/mnt/Blue/other'), false)
  assert.equal(await folderAvailable('/mnt/Gold'), true)
  assert.equal(starts, 1)
  stuck!.emit('close', 1)
  stuck = undefined
  const recovered = folderAvailable('/mnt/Blue')
  await Promise.resolve()
  stuck!.emit('close', 0)
  assert.equal(await recovered, true)
  assert.equal(starts, 2)
})

test('Failed probe starts release their slots and a missing system test can use PATH', async t => {
  const programs: string[] = []
  probes(t, (child, program, path) => {
    if (path === '/busy') child.emit('error', { code: 'EAGAIN' })
    else {
      programs.push(program)
      if (program.startsWith('/')) {
        child.emit('error', { code: 'ENOENT' })
        child.emit('close', -2)
      } else child.emit('close', 0)
    }
  })
  for (let i = 0; i < 20; i++) assert.equal(await folderAvailable('/busy'), false)
  assert.equal(await folderAvailable('/ready'), true)
  assert.equal(programs.at(-1), 'test')
})
