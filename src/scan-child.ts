import { statSync } from 'node:fs'
import { canonical } from './paths.ts'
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
  process.once('message', (paths: string[]) => process.send?.(paths.map(canonical)))
}
