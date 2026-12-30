import { statSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { findRepositories, scanLimit } from './scan.ts'

const [, , root, depth] = process.argv
if (process.send && root && depth) {
  try {
    process.send(statSync(root).isDirectory()
      ? findRepositories(root, scanLimit, Number(depth), count => process.send?.(count))
      : null)
  } catch {
    process.send(null)
  }
} else if (process.send) {
  process.once('message', async (paths: string[]) => {
    // Let responsive folders finish even if one drive never answers.
    const keys: (string | null)[] = paths.map(() => null)
    const checks = Promise.all(paths.map(async (path, i) => {
      keys[i] = await realpath(path).catch(() => path)
    }))
    await Promise.race([checks, delay(3_000, undefined, { ref: false })])
    process.send?.(keys)
  })
}
