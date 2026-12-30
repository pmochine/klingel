import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fold, label, machineFor, parseSettings, readSettings, sshHost, type GroupEntry, type Machine, type ProjectEntry, type Settings } from './config.ts'
import { discover } from './discover.ts'
import { commandName, configPath } from './meta.ts'
import { projectPath, shortPath } from './paths.ts'
import { absolutePath } from './ssh.ts'
import { scanDepth, scanFolder, type Scan } from './scan.ts'
import { ask, choose, folderQuestion, recent } from './selection.ts'

export { findRepositories, scanDepth } from './scan.ts'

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
  const additions: { group: string, name: string, path: string, entry: ProjectEntry }[] = []
  const parents = new Map<string, GroupEntry>()
  for (const repository of repositories) {
    const path = remote ? absolutePath(remote.home, repository) : projectPath(repository)
    if (known.has(path)) continue
    known.add(path)
    const stored = shortPath(path, remote?.home)
    const group = parents.get(dirname(path)) ?? groupFor(draft.groups, dirname(path), (project, group) => {
      const sameMachine = location(project)
      if (sameMachine) return dirname(sameMachine) === dirname(path)
      // Matching folder trees can share a visible group, even when their home folders differ.
      if (group.hidden) return false
      const other = projectPath(project.path, project.machine)
      const portable = project.machine ? other : shortPath(other)
      return dirname(portable) === dirname(stored) || dirname(other) === dirname(path)
    })
    parents.set(dirname(path), group)
    const name = basename(path)
    const entry = { name, path: stored, ...(remote && { machine: remote.machine }) }
    group.projects.push(entry)
    additions.push({ group: group.name, name, path, entry })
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

export interface InitOptions {
  yes?: boolean
  machine?: string
  ssh?: string
  depth?: string
  recent?: string
  start?: boolean
}

function sshSetup(settings: Settings, host: string, name?: string): Machine {
  if (!sshHost(host)) throw new Error('Use one SSH host or alias. Put SSH options in your SSH configuration.')
  const prior = settings.machines?.find(item => item.host === host)
  if (prior && (!name || fold(name) === fold(prior.name))) return prior
  const proposed = name ?? host.split('@').at(-1)!
  if (!label(proposed) || proposed.length > 120 || proposed.trim() !== proposed
    || /\p{Bidi_Control}/u.test(proposed) || fold(proposed) === 'local') {
    throw new Error('Choose a short display name with --machine. The name "local" is reserved.')
  }
  if (settings.machines?.some(item => fold(item.name) === fold(proposed))) {
    throw new Error('That machine name is already in use. Choose another with --machine.')
  }
  const created = { name: proposed, host }
  settings.machines ??= []
  settings.machines.push(created)
  return created
}

function clean(path: string) {
  return path.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '?')
}

async function search(roots: string[], depth: number, machine?: Machine) {
  const found: string[] = []
  const activity: Scan['activity'] = {}
  let failed = 0
  let remote
  function report(scan: Scan) {
    found.push(...scan.repositories)
    Object.assign(activity, scan.activity)
    console.error(`Checked ${scan.visited} folders. Found ${scan.repositories.length} repositories.`)
    if (scan.truncated) console.error('Stopped at the scan limit. Pass a narrower folder to see the rest.')
    if (scan.unreadable) console.error(`${scan.unreadable} folders could not be read.`)
    if (scan.clipped) {
      const hint = depth < 32 ? `Try --depth ${Math.min(depth + 4, 32)} or pass a narrower folder.` : 'Pass a narrower folder.'
      console.error(`Skipped ${scan.clipped} folders below depth ${depth}. ${hint}`)
    }
  }
  function missing(name: string, reason: string) {
    failed++
    console.error(`${reason}: ${clean(name)}. Skipping it.`)
  }
  if (machine) {
    const message = 'Searching ' + machine.name + ' over SSH …'
    console.error(message)
    const progress = setInterval(() => console.error(message), 3_000)
    const scan = await discover(machine.host, roots, depth).catch(() => {
      throw new Error(`Cannot scan ${machine.name}. Check SSH access and the remote folders.`)
    }).finally(() => clearInterval(progress))
    remote = { machine: machine.name, home: scan.home }
    for (const index of scan.missing) missing(roots[index]!, 'Missing or unreadable folder')
    report(scan)
  } else for (const folder of roots) {
    const root = resolve(projectPath(folder))
    if (!folder || !label(root) || /\p{Bidi_Control}/u.test(root)) { missing(folder, 'Invalid folder'); continue }
    console.error(`Searching ${shortPath(root)} …`)
    try {
      const scan = await scanFolder(root, depth, count => console.error(`  Checked ${count} folders …`))
      if (scan) report(scan)
      else missing(folder, 'Missing or unreadable folder')
    } catch {
      missing(folder, 'Scan timed out or failed')
    }
  }
  if (failed) console.error(`Searched ${roots.length - failed} of ${roots.length} requested folders.`)
  return { found, activity, remote, failed }
}

export async function init(folders: string[], options: InitOptions, file = configPath, prompt = process.stdin.isTTY ? ask : undefined) {
  const { settings, raw } = readSettings(file)
  const { yes, machine: selected } = options
  const depth = options.depth === undefined ? scanDepth : Number(options.depth)
  if (!/^\d{1,2}$/.test(options.depth ?? String(scanDepth)) || depth > 32) throw new Error('Use --depth with a number from 0 to 32.')
  if (options.recent !== undefined && !/^[1-9]\d{0,4}$/.test(options.recent)) throw new Error('Use --recent with a positive number of days.')
  const machine = options.ssh !== undefined ? sshSetup(settings, options.ssh, selected)
    : selected === undefined ? undefined : machineFor(settings, selected)
  if (!folders.length && !machine && !yes && prompt) folders = await folderQuestion(prompt)
  const roots = folders.length ? folders : ['.']
  const { found, activity, remote, failed } = await search(roots, depth, machine)
  if (failed === roots.length) throw new Error('No accessible folders. Nothing changed.')
  const { draft, additions } = plan(settings, found, remote)
  if (!additions.length) {
    console.log(found.length ? 'Nothing new. All repositories are already listed.' : 'No git repositories found.')
    return found.length > 0
  }
  let items = options.recent ? recent(additions, activity, Number(options.recent)) : additions
  if (prompt && !yes && items.length > 12) items = await choose(items, activity, prompt)
  if (!items.length) {
    console.log('No projects selected. Nothing changed.')
    return false
  }
  console.log('Suggested group and project names' + (machine ? ' on ' + machine.name : ''))
  let group = ''
  for (const item of items.toSorted((a, b) => a.group.localeCompare(b.group, 'en'))) {
    if (item.group !== group) console.log('\n' + (group = item.group))
    console.log(`  + ${item.name}  (${shortPath(item.path, remote?.home)})`)
  }
  console.log(`\n${items.length} new ${items.length === 1 ? 'project' : 'projects'} for ${shortPath(file)}`)
  console.log(`Change names later in Settings > Projects and groups or with ${commandName} rename.`)
  if (!yes) {
    if (!prompt) {
      console.log('Preview only. Run again with --yes to write.')
      return false
    }
    const question = raw === null ? 'Write this configuration?' : 'Add these to your configuration?'
    if (!/^y(es)?$/i.test(await prompt(question + ' [y/N]'))) {
      console.log('Nothing changed.')
      return false
    }
  }
  if (items.length !== additions.length) {
    const excluded = new Set(additions.map(item => item.entry))
    for (const item of items) excluded.delete(item.entry)
    draft.groups = draft.groups.filter((group, i) => {
      group.projects = group.projects.filter(project => !excluded.has(project))
      return i < settings.groups.length || group.projects.length > 0
    })
  }
  saveSettings(file, raw, draft)
  console.log(options.start ? 'Saved.' : `Saved. Start the page with: ${commandName} (or reload it if it is already open)`)
  return true
}
