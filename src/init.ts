import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { label, machineFor, parseSettings, readSettings, type GroupEntry, type ProjectEntry, type Settings } from './config.ts'
import { discover, scanDepth, scanLimit, skipped } from './discover.ts'
import { commandName, configPath } from './meta.ts'
import { canonical, projectPath, shortPath } from './paths.ts'
import { absolutePath } from './ssh.ts'

export { scanDepth }

/**
 * Git repositories below a folder. Linked worktrees and submodules (where .git is a file)
 * are left out, symlinks are not followed, and nothing inside a repository is searched.
 */
export function findRepositories(root: string, maxFolders = scanLimit) {
  const repositories: string[] = []
  let visited = 0
  let truncated = false
  let unreadable = 0
  function walk(folder: string, depth: number) {
    if (visited >= maxFolders) {
      truncated = true
      return
    }
    visited++
    const git = lstatSync(join(folder, '.git'), { throwIfNoEntry: false })
    if (git) {
      if (git.isDirectory()) repositories.push(folder)
      return
    }
    if (depth >= scanDepth) return
    let entries
    try {
      entries = readdirSync(folder, { withFileTypes: true })
    } catch {
      unreadable++
      return
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !skipped.has(entry.name) && label(entry.name)) {
        walk(join(folder, entry.name), depth + 1)
      }
    }
  }
  walk(canonical(resolve(root)), 0)
  return { repositories, truncated, unreadable }
}

function groupFor(groups: GroupEntry[], folder: string, sibling: (project: ProjectEntry, group: GroupEntry) => boolean) {
  const holds = (group: GroupEntry) => group.projects.some(project => sibling(project, group))
  const base = basename(folder) || 'projects'
  const names = [base, `${basename(dirname(folder))}/${base}`]
  for (let number = 2; ; number++) {
    const name = names.shift() ?? `${base} ${number}`
    const renamed = groups.find(item => item.initName === name && (holds(item) || !item.projects.length))
    if (renamed) return renamed
    const group = groups.find(item => item.name === name)
    if (group && (holds(group) || !group.projects.length)) return group
    if (!group) {
      const created: GroupEntry = { name, projects: [] }
      groups.push(created)
      return created
    }
  }
}

/** Adds what is new. Existing entries are never changed or removed. */
export function plan(settings: Settings, repositories: string[], remote?: { machine: string, home: string }) {
  const draft = structuredClone(settings)
  function location(project: ProjectEntry) {
    if (project.machine !== remote?.machine) return undefined
    return remote ? absolutePath(remote.home, project.path) : projectPath(project.path)
  }
  const known = new Set(draft.groups.flatMap(group => group.projects.map(location)))
  const additions: { group: string, name: string, path: string }[] = []
  for (const repository of repositories) {
    const path = remote ? absolutePath(remote.home, repository) : canonical(repository)
    if (known.has(path)) continue
    known.add(path)
    const stored = shortPath(path, remote?.home)
    const group = groupFor(draft.groups, dirname(path), (project, group) => {
      const sameMachine = location(project)
      if (sameMachine) return dirname(sameMachine) === dirname(path)
      // Matching folder trees can share a visible group, even when their home folders differ.
      if (group.hidden) return false
      const other = projectPath(project.path, project.machine)
      const portable = project.machine ? other : shortPath(other)
      return dirname(portable) === dirname(stored) || dirname(other) === dirname(path)
    })
    const name = basename(path)
    group.projects.push({ name, path: stored, ...(remote && { machine: remote.machine }) })
    additions.push({ group: group.name, name, path })
  }
  return { draft, additions }
}

/** Atomic and private. Refuses to write if the file changed since it was read. */
export function saveSettings(file: string, previous: string | null, settings: Settings) {
  const raw = JSON.stringify(settings, null, 2) + '\n'
  parseSettings(raw)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.tmp`
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, raw)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    if (previous === null) {
      // Unlike rename, link fails when the file exists, so nothing can be overwritten.
      linkSync(temp, file)
      unlinkSync(temp)
      return
    }
    // A symlinked config (dotfiles) is left alone instead of being replaced by a file.
    if (!lstatSync(file).isFile()) throw new Error(file + ' is a link, not a file. Edit its target by hand.')
    if (readFileSync(file, 'utf8') !== previous) {
      throw new Error('The configuration changed in the meantime')
    }
    renameSync(temp, file)
  } catch (error) {
    unlinkSync(temp)
    throw error
  }
}

async function confirm(question: string) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return /^y(es)?$/i.test((await prompt.question(question + ' [y/N] ')).trim())
  } finally {
    prompt.close()
  }
}

export async function init(folders: string[], yes: boolean, file = configPath, selected?: string) {
  const { settings, raw } = readSettings(file)
  const machine = selected === undefined ? undefined : machineFor(settings, selected)
  const roots = folders.length ? folders : ['.']
  const found: string[] = []
  let remote
  if (machine) {
    const scan = await discover(machine.host, roots).catch(() => {
      throw new Error(`Cannot scan ${machine.name}. Check SSH access and the remote folders.`)
    })
    remote = { machine: machine.name, home: scan.home }
    if (scan.truncated) console.log('Stopped early. Pass a narrower folder to see the rest.')
    if (scan.unreadable) console.log(`${scan.unreadable} folders could not be read.`)
    found.push(...scan.repositories)
  } else for (const folder of roots) {
    if (!lstatSync(canonical(resolve(folder)), { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error('Not a folder: ' + folder)
    }
    const { repositories, truncated, unreadable } = findRepositories(folder)
    if (truncated) console.log(`Stopped early in ${folder}. Pass a narrower folder to see the rest.`)
    if (unreadable) console.log(`${unreadable} folders in ${folder} could not be read.`)
    found.push(...repositories)
  }
  const { draft, additions } = plan(settings, found, remote)
  if (!additions.length) {
    console.log(found.length ? 'Nothing new. All repositories are already listed.' : 'No git repositories found.')
    return
  }
  console.log('Suggested group and project names' + (machine ? ' on ' + machine.name : ''))
  let group = ''
  for (const item of additions.toSorted((a, b) => a.group.localeCompare(b.group, 'en'))) {
    if (item.group !== group) console.log('\n' + (group = item.group))
    console.log(`  + ${item.name}  (${shortPath(item.path, remote?.home)})`)
  }
  console.log(`\n${additions.length} new ${additions.length === 1 ? 'project' : 'projects'} for ${shortPath(file)}`)
  console.log(`Change names later in Settings > Projects and groups or with ${commandName} rename.`)
  if (!yes) {
    if (!process.stdin.isTTY) return console.log('Preview only. Run again with --yes to write.')
    if (!await confirm(raw === null ? 'Write this configuration?' : 'Add these to your configuration?')) {
      return console.log('Nothing changed.')
    }
  }
  saveSettings(file, raw, draft)
  console.log(`Saved. Start the page with: ${commandName} (or reload it if it is already open)`)
}
