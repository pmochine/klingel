import { execFile, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

export const root = dirname(dirname(fileURLToPath(import.meta.url)))
export const main = join(root, 'src/main.ts')

/** A temporary HOME with its own folder for stand-in programs. Removed after the test. */
export function home(t: TestContext) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'kl-')))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const bin = join(folder, 'bin')
  mkdirSync(bin)
  const env = { HOME: folder, T3CODE_HOME: join(folder, 't3-only'), PATH: bin, TMPDIR: folder }
  function stub(name: string, program: string) {
    writeFileSync(join(bin, name), '#!' + process.execPath + '\n' + program, { mode: 0o700 })
  }
  return { folder, bin, env, stub }
}

export function cli(env: Record<string, string>, args: string[], script = main) {
  return new Promise<{ code: number, stdout: string, stderr: string }>(resolve => {
    execFile(process.execPath, [script, ...args], { env, cwd: env.HOME, timeout: 30_000 }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr }))
  })
}

/** Starts the server on a free port and returns its address. */
export function start(t: TestContext, env: Record<string, string>, args: string[] = [], script = main) {
  const child = spawn(process.execPath, [script, '--port', '0', ...args], { env, cwd: env.HOME, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => new Promise<void>(resolve => {
    if (child.exitCode !== null) return resolve()
    child.once('exit', () => resolve())
    child.kill()
  }))
  return new Promise<{ origin: string, output: () => string }>((resolve, reject) => {
    let output = ''
    const timer = setTimeout(() => reject(new Error('No address: ' + output)), 15_000)
    const read = (chunk: Buffer) => {
      output += chunk
      const origin = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0]
      if (origin) {
        clearTimeout(timer)
        resolve({ origin, output: () => output })
      }
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.once('exit', () => reject(new Error('Exited early: ' + output)))
  })
}

/** The API answer once no read is running any more. */
export async function settled(origin: string, attempts = 100) {
  for (let i = 0; i < attempts; i++) {
    const response = await fetch(origin + '/api/projects')
    const text = await response.text()
    if (!JSON.parse(text).refreshing) return { text, data: JSON.parse(text) }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('Sources never settled')
}
