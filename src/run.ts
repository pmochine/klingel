import { execFile } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const sessionsRoot = join(homedir(), '.config/herdr/sessions')

export function validSession(name: string) {
  return name !== '.' && name !== '..' && name.length > 0 && !/[/\p{Cc}]/u.test(name)
}

export type Problem = 'missing' | 'unreachable' | 'disconnected' | 'approval'

/** Carries no output of the failed tool, which could contain private data. */
export class SourceError extends Error {
  readonly problem: Problem
  constructor(problem: Problem) {
    super(problem === 'disconnected' ? 'Not connected. Reconnect the drive or computer.' :
      problem === 'missing' ? 'Command not found' : 'Source not reachable')
    this.problem = problem
  }
}

export function unknownProject(stderr: string, path: string) {
  return stderr.trim() === `No T3 Code project matches '${path}'. Pass a project id or a path inside a project.`
}

export function readJson(command: string, args: string[], socket?: string, timeout = 5_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      shell: false,
      timeout,
      killSignal: 'SIGKILL',
      maxBuffer: 2 * 1024 * 1024,
      encoding: 'utf8',
      env: socket ? { ...process.env, HERDR_SOCKET_PATH: socket } : process.env,
    }, (error, stdout, stderr) => {
      if (error) {
        // A folder that T3 does not know yet simply has no chats.
        if (command === 't3' && error.code === 1 && unknownProject(stderr, args[3]!)) resolve([])
        else reject(new SourceError(error.code === 'ENOENT' ? 'missing' : 'unreachable'))
        return
      }
      try {
        resolve(JSON.parse(stdout))
      } catch {
        reject(new SourceError('unreachable'))
      }
    })
  })
}

export function listThreads(path: string) {
  return readJson('t3', ['thread', 'list', '--project', path, '--json'])
}

// A leftover socket file does not prove that a session is running.
export async function activeSocket(session: string, root = sessionsRoot) {
  if (!validSession(session)) throw new SourceError('unreachable')
  const path = join(root, session, 'herdr.sock')
  if (!(await lstat(path).catch(() => null))?.isSocket()) throw new SourceError('unreachable')
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection(path)
    socket.setTimeout(500, () => socket.destroy(new SourceError('unreachable')))
    socket.on('error', () => reject(new SourceError('unreachable')))
    socket.once('connect', () => {
      socket.destroy()
      resolve()
    })
  })
  return path
}

export async function listSession(session: string) {
  const socket = await activeSocket(session)
  return Promise.all([
    readJson('herdr', ['workspace', 'list'], socket, 2_500),
    readJson('herdr', ['pane', 'list'], socket, 2_500),
  ])
}
