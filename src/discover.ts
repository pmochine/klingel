import { posix } from 'node:path'
import { label } from './config.ts'
import { backups, entryLimit, scanDepth, scanLimit, skip, skipped, type Scan } from './scan.ts'
import { absolutePath, exchange, remotePath } from './ssh.ts'

// One POSIX script for all roots. Use stat only for mtimes, with a fallback
// for hosts without either the GNU or BSD version. Never read a Git log.
export async function discover(host: string, folders: string[], depth = scanDepth, saved: string[] = []) {
  if (!Number.isInteger(depth) || depth < 0 || depth > 32) throw new Error('Invalid depth')
  const patterns = [...skipped.map(name => "*/'" + name + "'"), ...backups.map(suffix => '*' + suffix)].join('|')
  // A requested root may be an alias. Only use physical paths for comparison.
  // Never store them, report them, or trust them as extra scan roots.
  const compare = [...new Set([...folders, ...saved])]
  const script = `identity() {
  physical=$(CDPATH= cd -P "$1" 2>/dev/null && pwd -P) || physical=
  printf '%s\\000' "$physical"
}
${compare.map(path => 'identity ' + remotePath(path)).join('\n')}
visited=0
entries=0
unreadable=0
clipped=0
truncated=0
missing_t3=0
command -v t3 >/dev/null 2>&1 || missing_t3=1
stat_cmd=/usr/bin/stat
if [ ! -x "$stat_cmd" ]; then stat_cmd=/bin/stat; fi
if "$stat_cmd" -c %Y / >/dev/null 2>&1; then stat_args='-c %Y'
elif "$stat_cmd" -f %m / >/dev/null 2>&1; then stat_args='-f %m'
else stat_cmd=
fi
repo() {
  latest=0
  if [ -n "$stat_cmd" ]; then
    for value in $("$stat_cmd" $stat_args "$1/.git/logs/HEAD" "$1/.git/index" "$1/.git/HEAD" 2>/dev/null || :); do
      if [ "$value" -gt "$latest" ] 2>/dev/null; then latest=$value; fi
    done
    if [ "$latest" = 0 ]; then
      value=$("$stat_cmd" $stat_args "$1" 2>/dev/null || :)
      if [ "$value" -gt 0 ] 2>/dev/null; then latest=$value; fi
    fi
  fi
  printf 'repo\\000%s\\000%s\\000' "$1" "$latest"
}
walk() {
  if [ "$visited" -ge ${scanLimit} ]; then truncated=1; return; fi
  visited=$((visited + 1))
  if [ ! -r "$1" ] || [ ! -x "$1" ]; then unreadable=$((unreadable + 1)); return; fi
  if [ -e "$1/.git" ] || [ -L "$1/.git" ]; then
    if [ -d "$1/.git" ] && [ ! -L "$1/.git" ]; then repo "$1"; fi
    return 0
  fi
  for child in "$1"/*; do
    entries=$((entries + 1))
    if [ "$entries" -gt ${entryLimit} ] || [ "$truncated" = 1 ]; then truncated=1; return; fi
    case "$child" in ${patterns}) continue;; esac
    if [ -d "$child" ] && [ ! -L "$child" ]; then
      if [ "$2" -ge ${depth} ]; then clipped=$((clipped + 1)); else walk "$child" "$(($2 + 1))"; fi
    fi
  done
}
scan() {
  if [ ! -d "$1" ] || [ ! -r "$1" ] || [ ! -x "$1" ]; then
    printf 'missing\\000%s\\000' "$2"
  else
    walk "$1" 0
  fi
}
${folders.map((folder, i) => 'scan ' + remotePath(folder) + ' ' + i).join('\n')}
printf 'stats\\000%s\\000%s\\000%s\\000%s\\000%s\\000' "$truncated" "$unreadable" "$clipped" "$visited" "$missing_t3"`
  const { field, home, finish } = await exchange(host, script, 'scan')
  const roots = folders.map(folder => absolutePath(home, folder))
  const aliases = new Map<string, string>()
  for (const name of compare) {
    const target = field()
    if (!target) continue
    if (!target.startsWith('/') || target.length > 4096 || target.split('/').includes('..')) throw new Error('Invalid folder')
    aliases.set(absolutePath(home, name), target)
  }
  const repositories: string[] = []
  const activity: Scan['activity'] = {}
  const missing = new Set<number>()
  function count(max: number) {
    const value = field()
    if (!/^\d{1,12}$/.test(value) || Number(value) > max) throw new Error('Invalid scan status')
    return Number(value)
  }
  for (;;) {
    const marker = field()
    if (marker === 'stats') break
    if (marker === 'missing') {
      const index = count(roots.length - 1)
      if (missing.has(index)) throw new Error('Invalid folder')
      missing.add(index)
      continue
    }
    if (marker !== 'repo') throw new Error('Invalid scan result')
    const raw = field()
    const modified = count(253402300799)
    const path = posix.resolve('/', raw)
    const inside = roots.find(root => {
      const relative = posix.relative(root, path)
      const parts = relative ? relative.split('/') : []
      return parts.length <= depth && parts.every(name => !skip(name))
    })
    if (!raw.startsWith('/') || raw.length > 4096 || raw.split('/').includes('..') || !inside
      || repositories.length >= scanLimit) throw new Error('Invalid repository list')
    if (label(path) && label(posix.basename(path))) {
      const base = aliases.get(inside)
      if (base) aliases.set(path, posix.join(base, posix.relative(inside, path)))
      repositories.push(path)
      activity[path] = modified * 1000
    }
  }
  const truncated = !!count(1)
  const unreadable = count(scanLimit)
  const clipped = count(entryLimit)
  const visited = count(scanLimit)
  const missingT3 = !!count(1)
  finish()
  return { home, aliases, repositories: repositories.sort((a, b) => a.localeCompare(b, 'en')), activity, missing,
    truncated, unreadable, clipped, visited, missingT3 }
}
