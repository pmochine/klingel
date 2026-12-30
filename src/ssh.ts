import { execFile } from 'node:child_process'
import { posix } from 'node:path'
import { sshHost } from './config.ts'
import { SourceError, unknownProject, type Problem } from './run.ts'
import { parseThreads, type ThreadList } from './threads.ts'

// No local shell, password prompt, shared control socket or forwarded services.
// The only command passed to the remote login shell is the constant "sh -s".
const options = [
  '-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oUpdateHostKeys=no',
  '-oForwardAgent=no', '-oForwardX11=no', '-oClearAllForwardings=yes',
  '-oControlPath=none', '-oPermitLocalCommand=no', '-oConnectTimeout=4', '-oConnectionAttempts=1',
]

const fail = (): never => { throw new SourceError('unreachable') }

/** A single word for the remote POSIX shell, even across quotes and newlines. */
export function remotePath(path: string) {
  if (!path || path.includes('\0') || path.length > 4096) fail()
  const quote = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'"
  if (path === '~') return '"$HOME"'
  if (path.startsWith('~/')) return '"$HOME"/' + quote(path.slice(2))
  return path.startsWith('/') ? quote(path) : '"$HOME"/' + quote(path)
}

export function absolutePath(home: string, path: string) {
  return posix.resolve(home, path === '~' ? '.' : path.startsWith('~/') ? './' + path.slice(2) : path)
}

async function execute(host: string, script: string, signal?: AbortSignal) {
  if (!sshHost(host) || Buffer.byteLength(script) > 1024 * 1024) fail()
  let timedOut = false
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const child = execFile('ssh', [...options, '--', host, 'sh -s'], {
      shell: false, signal, timeout: 12_000, killSignal: 'SIGKILL',
      maxBuffer: 8 * 1024 * 1024, encoding: 'buffer',
      env: { ...process.env, SSH_ASKPASS_REQUIRE: 'never' },
    }, (error, stdout) => {
      timedOut = Boolean(error?.killed && error.signal === 'SIGKILL' && error.code == null && !signal?.aborted)
      if (error && !timedOut) reject(new SourceError(error.code === 'ENOENT' ? 'missing' : 'unreachable'))
      else resolve(stdout)
    })
    // An early disconnect can close the pipe before the script has been written.
    child.stdin?.on('error', () => {}).end(script)
  })
  try {
    // A timeout can cut the final UTF-8 character in half. Only complete fields count.
    const fields = timedOut ? bytes.subarray(0, bytes.lastIndexOf(0) + 1) : bytes
    return { reply: new TextDecoder('utf-8', { fatal: true }).decode(fields), timedOut }
  } catch {
    return fail()
  }
}

/** NUL framing keeps paths and multi-line JSON intact. Reject startup noise and incomplete replies. */
export async function exchange(host: string, body: string, signal?: AbortSignal) {
  const script = `set -e
printf 'K1\\000%s\\000' "$HOME"
${body}
printf 'end\\000'
`
  const { reply, timedOut } = await execute(host, script, signal)
  let offset = 0
  function field() {
    const end = reply.indexOf('\0', offset)
    if (end === -1) fail()
    const value = reply.slice(offset, end)
    offset = end + 1
    return value
  }
  if (field() !== 'K1') fail()
  const home = field()
  if (!home.startsWith('/') || home.length > 4096 || /[\p{Cc}\p{Bidi_Control}]/u.test(home)) fail()
  function finish() {
    if (field() !== 'end' || offset !== reply.length) fail()
  }
  function interrupted() {
    if (!timedOut) return false
    const end = reply.indexOf('\0', offset)
    return end === -1 || reply.indexOf('\0', end + 1) === -1
  }
  return { home, field, finish, interrupted }
}

export type Batch = Map<string, ThreadList | Problem>

/** One SSH process per machine. Each T3 call gets only its own project and no script input. */
export async function readMachine(host: string, paths: string[], signal?: AbortSignal): Promise<Batch> {
  const body = `threads() {
  status=0
  if [ -d "$1" ]; then
    t3 thread list --project "$1" --json </dev/null 2>&1 || status=$?
  else
    status=absent
  fi
  printf '\\000%s:%s\\000' "$2" "$status"
}
${paths.map((path, index) => 'threads ' + remotePath(path) + ' ' + index).join('\n')}`
  const { home, field, finish, interrupted } = await exchange(host, body, signal)
  const result: Batch = new Map()
  for (const [index, path] of paths.entries()) {
    // Only the local deadline can cut a batch short. An early EOF, malformed
    // status, oversized reply or failed SSH command still rejects the batch.
    if (interrupted()) {
      result.set(path, 'disconnected')
      return result
    }
    const text = field()
    const trailer = field()
    if (!trailer.startsWith(index + ':')) fail()
    const status = trailer.slice(trailer.indexOf(':') + 1)
    if (status === 'absent' && !text) {
      result.set(path, 'disconnected')
      continue
    }
    if (!/^\d{1,3}$/.test(status)) fail()
    try {
      if (Buffer.byteLength(text) > 2 * 1024 * 1024) fail()
      if (status === '0') result.set(path, parseThreads(JSON.parse(text)))
      else if (status === '1' && unknownProject(text, absolutePath(home, path))) result.set(path, parseThreads([]))
      else result.set(path, status === '127' ? 'missing' : 'unreachable')
    } catch {
      result.set(path, 'unreachable')
    }
  }
  finish()
  return result
}
