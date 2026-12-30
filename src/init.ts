import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { clean, fold, label, machineFor, parseSettings, readSettings, sshHost, type GroupEntry, type LinkedMachine, type ProjectEntry, type Settings, type SshMachine } from './config.ts'
import { discover } from './discover.ts'
import { commandName, configPath } from './meta.ts'
import { projectPath, shortPath } from './paths.ts'
import { absolutePath, ScanTimeout } from './ssh.ts'
import { resolveAliases, scanDepth, scanFolder, type Scan } from './scan.ts'
import { ask, choose, folderQuestion, recent, type Ask } from './selection.ts'
import { T3Session, type T3, type KnownProject } from './t3.ts'

export { findRepositories, scanDepth } from './scan.ts'

function groupFor(groups: GroupEntry[], folder: string, sibling: (project: ProjectEntry, group: GroupEntry) => boolean) {
  const holds = (group: GroupEntry) => group.projects.some(project => sibling(project, group))
  const folderName = basename(folder)
  const base = label(folderName) ? folderName : 'projects'
  const parent = basename(dirname(folder))
  const names = [base]
  if (parent) names.push(parent + ' ' + base)
  let number = 2
  for (;;) {
    const name = names.shift() ?? `${base} ${number++}`
    const key = fold(name)
    const renamed = groups.find(item => item.initName && fold(item.initName) === key && (holds(item) || !item.projects.length))
    if (renamed) return renamed
    const group = groups.find(item => fold(item.name) === key)
    if (group && (holds(group) || !group.projects.length)) return group
    if (!group) {
      const created: GroupEntry = { name, ...(name !== base && { initName: name }), projects: [] }
      groups.push(created)
      return created
    }
  }
}

/** Adds what is new. Existing entries are never changed or removed. */
export function plan(settings: Settings, repositories: string[], remote?: { machine: string, home: string },
  aliases = new Map<string, string>()) {
  const identity = (path: string) => aliases.get(path) ?? path
  const draft = structuredClone(settings)
  function location(project: ProjectEntry) {
    if (project.machine !== remote?.machine) return undefined
    return identity(remote ? absolutePath(remote.home, project.path) : projectPath(project.path))
  }
  const known = new Set(draft.groups.flatMap(group => group.projects.map(location)))
  const additions: { group: string, name: string, path: string, entry: ProjectEntry }[] = []
  const parents = new Map<string, GroupEntry>()
  for (const repository of repositories) {
    const path = remote ? absolutePath(remote.home, repository) : projectPath(repository)
    const key = identity(path)
    if (known.has(key)) continue
    known.add(key)
    const stored = shortPath(path, remote?.home)
    const group = parents.get(dirname(path)) ?? groupFor(draft.groups, dirname(path), (project, group) => {
      const sameMachine = location(project)
      if (sameMachine) return dirname(sameMachine) === dirname(key)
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
  const temp = `${file}.${randomUUID()}.tmp`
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
  t3?: boolean
  linked?: boolean
  't3-port'?: string
}

function sshSetup(settings: Settings, host: string, name?: string): SshMachine {
  if (!sshHost(host)) throw new Error('Use one SSH host or alias. Put SSH options in your SSH configuration.')
  const prior = settings.machines?.find(item => item.host === host)
  if (prior && prior.via !== 't3') {
    if (name && fold(name) !== fold(prior.name)) throw new Error(`This SSH host is already saved. Use --machine ${prior.name}.`)
    return prior
  }
  let proposed = name ?? 'Remote'
  if (name === undefined) {
    for (let n = 2; settings.machines?.some(item => fold(item.name) === fold(proposed)); n++) proposed = 'Remote ' + n
  }
  if (!label(proposed) || proposed.length > 120 || proposed.trim() !== proposed
    || fold(proposed) === 'local') {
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

async function search(roots: string[], depth: number, machine?: SshMachine, saved?: string[]) {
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
    for (const root of roots) {
      const short = shortPath(root)
      if (short !== root) console.error(`This looks like a local path. For the remote home, quote '${clean(short)}'.`)
    }
    const message = 'Searching ' + machine.name + ' over SSH …'
    console.error(message)
    const progress = setInterval(() => console.error(message), 3_000)
    const scan = await discover(machine.host, roots, depth, saved).catch(error => {
      if (error instanceof ScanTimeout) throw new Error(`The scan on ${machine.name} timed out. Try a narrower folder.`)
      throw new Error(`Cannot scan ${machine.name}. Check SSH access and the remote folders.`)
    }).finally(() => clearInterval(progress))
    if (scan.missingT3) {
      console.error(`The t3 command is missing from the SSH session's PATH on ${machine.name}. Install it there or add it to PATH.`)
      console.error(`Check with: ssh ${machine.host} t3 --version`)
    }
    remote = { machine: machine.name, home: scan.home, aliases: scan.aliases }
    for (const index of scan.missing) missing(roots[index]!, 'Missing or unreadable folder')
    report(scan)
  } else for (const folder of roots) {
    const root = resolve(projectPath(folder))
    if (!folder || !label(root)) { missing(folder, 'Invalid folder'); continue }
    console.error(`Searching ${shortPath(root)} …`)
    try {
      const scan = await scanFolder(root, depth, count => console.error(count ? `  Checked ${count} folders …` : '  Waiting for the drive …'))
      if (scan) report(scan)
      else missing(folder, 'Missing or unreadable folder')
    } catch {
      missing(folder, 'Scan timed out or failed')
    }
  }
  if (failed) console.error(`Searched ${roots.length - failed} of ${roots.length} requested folders.`)
  return { found, activity, remote, failed }
}

async function chooseLink(t3: T3, settings: Settings, selected: string | undefined, prompt?: Ask): Promise<LinkedMachine> {
  const links = await t3.links()
  const guide = 'In T3 Code, open Settings > Environments > Linked environments.'
  if (!links.length) throw new Error('No linked computers. ' + guide)
  const prior = settings.machines?.find(item => selected && fold(item.name) === fold(selected))
  const matches = links.filter(item => !selected || (prior?.via === 't3'
    ? item.environment === prior.environment : fold(item.label) === fold(selected) || item.environment === selected))
  let link = matches.length === 1 ? matches[0] : undefined
  if (!link) {
    for (const [i, item] of links.entries()) console.log(`  ${i + 1}. ${item.label} (${item.environment}, ${item.status})`)
    if (!prompt || selected) throw new Error('Choose a linked computer with --machine and its environment ID.')
    const answer = await prompt('Which computer? Enter its number or press Enter to cancel:')
    link = links[Number(answer) - 1]
    if (!link) throw new Error('No computer selected. Nothing changed.')
  }
  if (link.status !== 'reachable') throw new Error(`${link.label} is ${link.status}. ${guide}`)
  const existing = settings.machines?.find(item => item.via === 't3' && item.environment === link.environment)
  if (existing?.via === 't3') return existing
  const base = link.label.slice(0, 110).replace(/\p{Cs}$/u, '').trimEnd() || 'Linked'
  let name = base
  for (let i = 2; fold(name) === 'local' || settings.machines?.some(item => fold(item.name) === fold(name)); i++) {
    name = base + ' ' + i
  }
  const created: LinkedMachine = { name, environment: link.environment, via: 't3' }
  settings.machines ??= []
  settings.machines.push(created)
  return created
}

export async function init(folders: string[], options: InitOptions, file = configPath,
  prompt = process.stdin.isTTY ? ask : undefined, session = new T3Session()) {
  const { settings, raw } = readSettings(file)
  const { yes, machine: selected } = options
  const depth = options.depth === undefined ? scanDepth : Number(options.depth)
  if (!/^\d{1,2}$/.test(options.depth ?? String(scanDepth)) || depth > 32) throw new Error('Use --depth with a number from 0 to 32.')
  if (options.recent !== undefined && !/^[1-9]\d{0,4}$/.test(options.recent)) throw new Error('Use --recent with a positive number of days.')
  if (options.ssh !== undefined && (options.linked || options.t3)) throw new Error('Choose SSH or T3 Code for this scan.')
  const configured = options.ssh !== undefined ? sshSetup(settings, options.ssh, selected)
    : selected === undefined || options.linked ? undefined : machineFor(settings, selected)
  const linked = options.linked || configured?.via === 't3'
  if (linked && folders.length) throw new Error('Linked environments list projects from T3 Code. Use --ssh to search remote folders.')
  if (options.t3 && (linked || configured)) throw new Error('--t3 imports local projects. Use --linked for another computer.')
  const port = options['t3-port'] === undefined ? settings.t3Port : Number(options['t3-port'])
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port <= 65535)) throw new Error('Invalid T3 Code port.')
  const portChanged = linked && port !== undefined && port !== settings.t3Port
  const interactive = !yes && !folders.length && !configured && !linked && !options.t3
  let useT3 = options.t3
  if (interactive && prompt) {
    useT3 = /^y(es)?$/i.test(await prompt('Include the projects T3 Code knows on this computer? This needs read-only approval. [y/N]'))
  } else if (!folders.length && !configured && !linked && !useT3) {
    console.error(`Use ${commandName} init --t3 to include projects known to T3 Code. Searching the current folder.`)
  }
  let machine = configured
  let known: KnownProject[] = []
  if (useT3 || linked) {
    try {
      const t3 = await session.login(port, linked ? 'linked' : 'import')
      if (linked) {
        machine = await chooseLink(t3, settings, selected, yes ? undefined : prompt)
        if (port) settings.t3Port = port
      }
      known = await t3.projects(machine?.environment)
      console.error(`Found ${known.length} projects in T3 Code.`)
    } catch (error) {
      if (linked || (!interactive && !folders.length)) throw error
      console.error(error instanceof Error ? error.message : 'T3 Code is unavailable.')
      console.error('Continuing with folders only.')
      useT3 = false
    } finally {
      if (!linked || !options.start) await session.close()
    }
  }
  if (interactive && prompt) folders = await folderQuestion(prompt, useT3)
  const roots = folders.length || useT3 || linked ? folders : ['.']
  const saved = settings.groups.flatMap(group => group.projects.filter(p => p.machine === machine?.name).map(p => p.path))
  const scan = await search(roots, depth, machine?.via === 't3' ? undefined : machine, saved)
  if (roots.length && scan.failed === roots.length && !known.length) throw new Error('No accessible folders. Nothing changed.')
  const remote = machine?.via === 't3' ? { machine: machine.name, home: '/' } : scan.remote
  const { found, activity } = scan
  for (const project of known) {
    found.push(project.path)
    activity[project.path] = Math.max(activity[project.path] ?? 0, project.modified)
  }
  // Scans already return physical roots. Resolve aliases only during local
  // setup, never while serving a page or while looking at a remote path.
  const paths = remote || !found.length ? [] : [
    ...saved.map(path => projectPath(path)),
    ...known.map(p => p.path),
  ]
  const aliases = scan.remote?.aliases ?? await resolveAliases(paths)
  const { draft, additions } = plan(settings, found, remote, aliases)
  const ids = new Map(known.map(project => [aliases.get(project.path) ?? project.path, project.id]))
  for (const { path, entry } of additions) {
    const id = ids.get(aliases.get(path) ?? path)
    if (id) entry.t3 = id
  }
  if (!additions.length && (!portChanged || !found.length)) {
    console.log(found.length ? 'Nothing new. All projects are already listed.' : useT3 || linked ? 'No projects found.' : 'No git repositories found.')
    return found.length > 0
  }
  let items = options.recent ? recent(additions, activity, Number(options.recent)) : additions
  if (prompt && !yes && items.length > 12) items = await choose(items, activity, prompt)
  if (!items.length && additions.length) {
    console.log('No projects selected. Nothing changed.')
    return false
  }
  if (portChanged) console.log(`Use local T3 Code HTTP port ${port} for linked computers.`)
  if (items.length) console.log('Suggested group and project names' + (machine ? ' on ' + machine.name : ''))
  let group = ''
  for (const item of items.toSorted((a, b) => a.group.localeCompare(b.group, 'en'))) {
    if (item.group !== group) console.log('\n' + (group = item.group))
    console.log(`  + ${item.name}  (${shortPath(item.path, remote?.home)})`)
  }
  console.log(`\n${items.length} new ${items.length === 1 ? 'project' : 'projects'} for ${shortPath(file)}`)
  if (items.length) console.log(`Change names later in Settings > Projects and groups or with ${commandName} rename.`)
  if (!yes) {
    if (!prompt) {
      console.log('Preview only. Run again with --yes to write.')
      return false
    }
    const question = raw === null ? 'Write this configuration?' : items.length ? 'Add these to your configuration?' : 'Save the new port?'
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
  if (options.start) console.log('Saved.')
  else if (linked) console.log(`Saved. Start the page in a terminal with ${commandName}. If its port is busy, use ${commandName} --port 0.`)
  else console.log(`Saved. Start the page with: ${commandName} (or reload it if it is already open)`)
  return true
}
