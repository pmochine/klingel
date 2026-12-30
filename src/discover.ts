import { posix } from 'node:path'
import { label } from './config.ts'
import { absolutePath, exchange, remotePath } from './ssh.ts'

export const skipped = new Set(['node_modules', 'vendor', 'worktrees', 'Library'])
export const scanDepth = 4
export const scanLimit = 20_000

// Use only POSIX shell builtins. Do not follow symlinks, enter repositories or read .git.
export async function discover(host: string, folders: string[]) {
  const script = `visited=0
unreadable=0
truncated=0
walk() {
  if [ "$visited" -ge ${scanLimit} ]; then truncated=1; return; fi
  visited=$((visited + 1))
  if [ -e "$1/.git" ] || [ -L "$1/.git" ]; then
    if [ -d "$1/.git" ] && [ ! -L "$1/.git" ]; then printf 'repo\\000%s\\000' "$1"; fi
    return
  fi
  if [ "$2" -ge ${scanDepth} ]; then return; fi
  if [ ! -r "$1" ] || [ ! -x "$1" ]; then unreadable=$((unreadable + 1)); return; fi
  for child in "$1"/*; do
    if [ "$truncated" = 1 ]; then return; fi
    case "$child" in ${Array.from(skipped, name => '*/' + name).join('|')}) continue;; esac
    if [ -d "$child" ] && [ ! -L "$child" ]; then walk "$child" "$(($2 + 1))"; fi
  done
}
scan() {
  if [ ! -d "$1" ] || [ -L "$1" ]; then exit 1; fi
  walk "$1" 0
}
${folders.map(folder => 'scan ' + remotePath(folder)).join('\n')}
printf 'stats\\000%s\\000%s\\000' "$truncated" "$unreadable"`
  const { field, home, finish } = await exchange(host, script)
  const roots = folders.map(folder => absolutePath(home, folder))
  const repositories: string[] = []
  let marker = field()
  while (marker === 'repo') {
    const raw = field()
    const path = posix.resolve('/', raw)
    const inside = roots.some(root => {
      const relative = posix.relative(root, path)
      const parts = relative ? relative.split('/') : []
      return parts.length <= scanDepth && parts.every(name => !name.startsWith('.') && !skipped.has(name))
    })
    if (!raw.startsWith('/') || raw.length > 4096 || raw.split('/').includes('..') || !inside
      || repositories.length >= scanLimit) throw new Error('Invalid repository list')
    // Unprintable file names cannot be stored as labels or shown in the preview.
    if (label(path) && label(posix.basename(path)) && !/\p{Bidi_Control}/u.test(path)) repositories.push(path)
    marker = field()
  }
  const truncated = field()
  const unreadable = field()
  finish()
  if (marker !== 'stats' || !/^[01]$/.test(truncated) || !/^\d{1,5}$/.test(unreadable) || Number(unreadable) > scanLimit) {
    throw new Error('Invalid scan status')
  }
  return { home, repositories: repositories.sort((a, b) => a.localeCompare(b, 'en')), truncated: truncated === '1', unreadable: Number(unreadable) }
}
