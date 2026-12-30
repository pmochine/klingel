import { createInterface } from 'node:readline/promises'

export type Ask = (question: string) => Promise<string>

export const ask: Ask = async question => {
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  const cancel = new AbortController()
  terminal.once('SIGINT', () => cancel.abort())
  terminal.once('close', () => cancel.abort())
  try {
    return (await terminal.question(question + ' ', { signal: cancel.signal })).trim()
  } catch {
    throw new Error('Cancelled. Nothing changed.')
  } finally {
    terminal.close()
  }
}

export async function folderQuestion(prompt: Ask, additional = false) {
  console.log(additional ? 'Optional extra folders, one per line. Press Enter to finish.'
    : 'Enter one folder per line. Press Enter to finish. An empty list searches the current folder.')
  const folders: string[] = []
  for (;;) {
    const folder = await prompt('Folder:')
    if (!folder) return folders
    folders.push(folder)
  }
}

function indices(value: string, count: number) {
  const selected = new Set<number>()
  for (const part of value.split(/[ ,]+/)) {
    const range = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!range) return
    const from = Number(range[1])
    const to = Number(range[2] ?? from)
    if (from < 1 || from > to || to > count) return
    for (let i = from; i <= to; i++) selected.add(i - 1)
  }
  return selected
}

export function recent<T extends { path: string }>(items: T[], activity: Record<string, number>, days: number) {
  const cutoff = Date.now() - days * 86_400_000
  return items.filter(item => (activity[item.path] ?? 0) >= cutoff)
}

/** Narrow a large import before printing its individual project names. */
export async function choose<T extends { group: string, path: string }>(items: T[], activity: Record<string, number>, prompt: Ask) {
  const counts = new Map<string, number>()
  for (const item of items) counts.set(item.group, (counts.get(item.group) ?? 0) + 1)
  const groups = [...counts.keys()].sort((a, b) => a.localeCompare(b, 'en'))
  console.log(`${items.length} projects in ${groups.length} groups. ${recent(items, activity, 30).length} active in the last 30 days.`)
  let next = 0
  for (;;) {
    for (const group of groups.slice(next, next + 20)) console.log(`  ${++next}. ${group} (${counts.get(group)})`)
    const more = next < groups.length ? '"more" for the next groups, ' : ''
    const input = (await prompt(`Choose groups (1,3-5), "recent 30" for the last 30 days, ${more}"all" or Enter to cancel:`)).toLowerCase()
    if (!input || input === 'n') return []
    if (input === 'all') return items
    if (more && input === 'more') continue
    const days = /^recent(?: +([1-9]\d{0,4}))?$/.exec(input)
    if (days) {
      const result = recent(items, activity, Number(days[1] ?? 30))
      if (result.length) return result
      console.log('No projects with activity in that period. Try more days or choose groups.')
      continue
    }
    const numbers = indices(input.replace(/^groups? +/, ''), groups.length)
    if (numbers?.size) {
      const selected = new Set([...numbers].map(i => groups[i]!))
      return items.filter(item => selected.has(item.group))
    }
    console.log('Choose a listed group number, a range, recent days or all.')
    next = 0
  }
}
