import { execFile } from 'node:child_process'
import { posix } from 'node:path'
import { sshHost } from './config.ts'
import { batchTimeout, projectLimit, SourceError, unknownProject, type Problem } from './run.ts'
import { parseThreads, type ThreadList } from './threads.ts'

// No local shell, password prompt, shared control socket or forwarded services.
// The only command passed to the remote login shell is the constant "sh -s".
const options = [
  '-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oUpdateHostKeys=no',
  '-oForwardAgent=no', '-oForwardX11=no', '-oClearAllForwardings=yes',
  '-oControlPath=none', '-oPermitLocalCommand=no', '-oRemoteCommand=none', '-oConnectTimeout=4', '-oConnectionAttempts=1',
]

const decoder = new TextDecoder('utf-8', { fatal: true })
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

export class ScanTimeout extends Error {}

async function execute(host: string, script: string, scan: boolean, signal?: AbortSignal) {
  if (!sshHost(host) || Buffer.byteLength(script) > 1024 * 1024) fail()
  return new Promise<{ reply: Buffer, diagnostics: string, clipped: 'time' | 'size' | false }>((resolve, reject) => {
    const child = execFile('ssh', [...options, '--', host, 'sh -s'], {
      shell: false, signal, timeout: scan ? 60_000 : batchTimeout, killSignal: 'SIGKILL',
      maxBuffer: 8 * 1024 * 1024, encoding: 'buffer',
      env: { ...process.env, SSH_ASKPASS_REQUIRE: 'never' },
    }, (error, stdout, stderr) => {
      const timedOut = Boolean(error?.killed && error.signal === 'SIGKILL' && error.code == null && !signal?.aborted)
      const clipped = timedOut ? 'time' : error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && 'size'
      if (timedOut && scan) reject(new ScanTimeout())
      else if (error && (scan || !clipped)) reject(new SourceError('unreachable'))
      else resolve({ reply: stdout, diagnostics: stderr.toString('utf8'), clipped })
    })
    // An early disconnect can close the pipe before the script has been written.
    child.stdin?.on('error', () => {}).end(script)
  })
}

/** NUL framing keeps paths and multi-line JSON intact. Reject startup noise and incomplete replies. */
export async function exchange(host: string, body: string, operation: 'scan' | 'read', signal?: AbortSignal) {
  const script = `set -e
printf 'K1\\000%s\\000' "$HOME"
${body}
printf 'end\\000'
`
  const { reply, clipped, diagnostics } = await execute(host, script, operation === 'scan', signal)
  let offset = 0
  // Split before decoding. A byte limit can cut through a UTF-8 character.
  function bytes() {
    const end = reply.indexOf(0, offset)
    if (end === -1) fail()
    const value = reply.subarray(offset, end)
    offset = end + 1
    return value
  }
  function field() {
    try { return decoder.decode(bytes()) } catch { return fail() }
  }
  if (field() !== 'K1') fail()
  const home = field()
  if (!home.startsWith('/') || home.length > 4096 || /[\p{Cc}\p{Bidi_Control}]/u.test(home)) fail()
  function finish() {
    if (clipped && reply.length - offset < 4 && 'end'.startsWith(reply.toString('utf8', offset))) return
    if (field() !== 'end' || offset !== reply.length) fail()
  }
  function interrupted() {
    if (!clipped) return false
    const end = reply.indexOf(0, offset)
    return (end === -1 || reply.indexOf(0, end + 1) === -1) && clipped
  }
  return { home, field, bytes, finish, interrupted, diagnostics }
}

export type Batch = Map<string, ThreadList | Problem> & { timedOut?: string[] }

/** One SSH process per machine. Each T3 call gets only its own project and no script input. */
export async function readMachine(host: string, paths: string[], signal?: AbortSignal): Promise<Batch> {
  const body = `threads() {
  printf '\\000%s\\000' "$2" >&2
  if [ -d "$1" ]; then
    # Keep JSON on stdout (3) and capture the exit code (4) separately.
    status=$({
      {
        status=0
        t3 thread list --project "$1" --json </dev/null 3>&- 4>&- || status=$?
        printf '%s' "$status" >&4
      } | command -p head -c ${projectLimit + 1} >&3
    } 4>&1)
  else
    status=absent
  fi
  printf '\\000%s:%s\\000' "$2" "$status"
} 3>&1
${paths.map((path, index) => 'threads ' + remotePath(path) + ' ' + index).join('\n')}`
  const { field, bytes, finish, interrupted, diagnostics } = await exchange(host, body, 'read', signal)
  // SSH itself may print a preamble. Only consult a matching diagnostic for exit 1.
  const errors = diagnostics.split('\0', 2 * paths.length + 1)
  const result: Batch = new Map()
  for (const [index, path] of paths.entries()) {
    // Only a local time or output limit can cut the batch short.
    const started = errors[2 * index + 1] === String(index)
    const limit = interrupted()
    if (limit) {
      // Only a first read could have used the whole budget. A late start
      // preserves the last result, even if the command timed out.
      if (!index) result.set(path, 'unreachable')
      else if (limit === 'time' && started) result.timedOut = [path]
      return result
    }
    const data = bytes()
    const trailer = field()
    if (!trailer.startsWith(index + ':')) fail()
    const status = trailer.slice(trailer.indexOf(':') + 1)
    if (status === 'absent' && !data.length) {
      result.set(path, 'disconnected')
      continue
    }
    if (!/^\d{1,3}$/.test(status)) fail()
    try {
      if (data.length > projectLimit) fail()
      if (status === '0') result.set(path, parseThreads(JSON.parse(decoder.decode(data))))
      else if (status === '1' && started && unknownProject(errors[2 * index + 2] ?? '')) result.set(path, parseThreads([]))
      else result.set(path, status === '127' ? 'missing' : 'unreachable')
    } catch {
      result.set(path, 'unreachable')
    }
  }
  finish()
  return result
}
