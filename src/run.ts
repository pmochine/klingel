import { execFile } from 'node:child_process'

export const batchTimeout = 12_000
export const projectLimit = 2 * 1024 * 1024

export type Problem = 'missing' | 'unreachable' | 'disconnected' | 'approval'

/** Carries no output of the failed tool, which could contain private data. */
export class SourceError extends Error {
  readonly problem: Problem
  constructor(problem: Problem) {
    super(problem === 'disconnected' ? 'Not connected. Reconnect the drive or computer.' :
      problem === 'approval' ? 'Sign in to T3 Code again in a terminal.' :
      problem === 'missing' ? 'Command not found' : 'Source not reachable')
    this.problem = problem
  }
}

// T3 0.1.18 reports the identifier it looked up, which may be an alias.
// Keep this limited to the specific diagnostic and exit code, never arbitrary errors.
export function unknownProject(stderr: string) {
  return /^No T3 Code project matches '.+'\. Pass a project id or a path inside a project\.$/m.test(stderr)
}

export function readJson(command: string, args: string[], timeout = 10_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      shell: false,
      timeout,
      killSignal: 'SIGKILL',
      maxBuffer: projectLimit,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      if (error) {
        // A folder that T3 does not know yet simply has no chats.
        if (command === 't3' && args[0] === 'thread' && error.code === 1 && unknownProject(stderr)) resolve([])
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

/** State of one chat. Zero messages keeps the conversation out of this process. */
export function showThread(id: string) {
  return readJson('t3', ['thread', 'show', id, '--messages', '0', '--json'])
}
