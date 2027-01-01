import { appendFileSync, statSync, writeFileSync } from 'node:fs'

const messages = {
  start: 'Server ready.',
  stopped: 'Server stopped.',
  error: 'Request failed.',
  open: 'Could not open a project.',
  config: 'Configuration is invalid. Keeping the last good one.',
  projects: 'Could not add new T3 Code projects.',
  crash: 'Unexpected error. Server stopped.',
}

export type Log = (event: keyof typeof messages) => void

// Fixed events only. Never requests, sources or error texts.
export function logger(file?: string): Log {
  return event => {
    const line = `${new Date().toISOString()} ${messages[event]}\n`
    if (!file) return void process.stderr.write(line)
    try {
      const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0
      const write = size + Buffer.byteLength(line) > 128 * 1024 ? writeFileSync : appendFileSync
      write(file, line, { mode: 0o600 })
    } catch {
      process.stderr.write('Log file not writable.\n')
    }
  }
}
