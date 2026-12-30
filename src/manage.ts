import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fold, label, machineFor, readSettings, type GroupEntry, type ProjectEntry, type Settings } from './config.ts'
import { requireFolder } from './disk.ts'
import { projectPath, shortPath } from './paths.ts'
import { saveSettings } from './init.ts'
import { configPath } from './meta.ts'

type Action = 'rename' | 'move' | 'hide' | 'show'
interface Match {
  group: GroupEntry
  project?: ProjectEntry
}

function describe({ group, project }: Match) {
  return project ? `${group.name}/${project.name} (${project.path}, --machine ${project.machine ?? 'local'})` : `group "${group.name}"`
}

function unique(matches: Match[], name: string) {
  if (!matches.length) throw new Error(`No match for "${name}".`)
  if (matches.length > 1) throw new Error(`Several matches for "${name}": ` + matches.map(describe).join(', '))
  return matches[0]!
}

// Use the raw entries, including hidden ones. Never infer a project from its group alone.
function lookup(settings: Settings, name: string, action: Action, groupOnly: boolean, machine?: string) {
  const entries: Match[] = []
  const filter = machine === undefined ? undefined : machineFor(settings, machine)?.name
  for (const group of settings.groups) {
    if (machine === undefined && (groupOnly || action === 'hide' || action === 'show')) entries.push({ group })
    if (!groupOnly) for (const project of group.projects) {
      if (machine === undefined || project.machine === filter) entries.push({ group, project })
    }
  }
  const query = fold(name)
  const exact = entries.filter(({ group, project }) => fold((project ?? group).name) === query
    || (project && (fold(group.name + '/' + project.name) === query || project.path === name)))
  return unique(exact.length ? exact : entries.filter(({ group, project }) =>
    fold((project ?? group).name).includes(query)), name)
}

export class GroupConflict extends Error {}

// A manually assembled group may have no single parent folder. Keep its original name then.
function suggestion({ group, project }: Match) {
  if (project) return basename(project.path) || project.name
  if (group.initName) return group.initName
  const parents = new Set(group.projects.map(item => dirname(item.path)))
  const parent = parents.values().next().value
  if (!parent || parents.size !== 1) return group.name
  const folder = basename(parent)
  if (!folder || folder === '~' || group.name.endsWith('/' + folder)) return group.name
  return folder
}

export interface Changes {
  name?: string
  target?: GroupEntry
  hidden?: boolean
}

/** Apply one edit to a draft. The CLI and page resolve their targets before calling this. */
export function updateEntry(settings: Settings, match: Match, changes: Changes) {
  const { group, project } = match
  const entry = project ?? group
  if (changes.name !== undefined) {
    const original = suggestion(match)
    const name = changes.name || original
    if (!label(name)) throw new Error('Invalid name.')
    if (!project) {
      const conflict = settings.groups.find(other => other !== group && fold(other.name) === fold(name))
      if (conflict) throw new GroupConflict(`Group "${conflict.name}" already exists.`)
      if (name === original) delete group.initName
      else group.initName = original
    }
    entry.name = name
  }
  if (changes.target && changes.target !== group) {
    if (!project) throw new Error('Only projects can be moved.')
    group.projects.splice(group.projects.indexOf(project), 1)
    changes.target.projects.push(project)
  }
  if (changes.hidden === true) entry.hidden = true
  if (changes.hidden === false) delete entry.hidden
}

export function change(action: Action, name: string, next = '', groupOnly = false, file = configPath, machine?: string) {
  if (!label(name) || ((action === 'rename' || action === 'move') && !label(next))) {
    throw new Error('Use a non-empty name without control characters.')
  }
  const { settings, raw } = readSettings(file)
  const { groups } = settings
  const match = lookup(settings, name, action, groupOnly, machine)
  const { group, project } = match
  const entry = project ?? group
  let message: string
  const changes: Changes = {}
  if (action === 'rename') {
    changes.name = next
    message = `Renamed "${entry.name}" to "${next}".`
  } else if (action === 'move') {
    const matches = groups.filter(item => fold(item.name) === fold(next))
    // Older files may already contain case-only duplicates.
    const target = matches.find(group => group.name === next) ?? (matches.length
      ? unique(matches.map(group => ({ group })), next).group : { name: next, projects: [] })
    if (target === group) return `"${entry.name}" is already in "${group.name}".`
    if (!matches.length) groups.push(target)
    changes.target = target
    message = `Moved "${entry.name}" to "${target.name}".`
  } else {
    changes.hidden = action === 'hide'
    message = `${changes.hidden ? 'Hid' : 'Unhid'} "${entry.name}".`
  }
  updateEntry(settings, match, changes)
  saveSettings(file, raw, settings)
  return message
}

/** Fix a mount point without rediscovering, unhiding or renaming any entries. */
export async function relocate(name: string, folder: string, disk: boolean, file = configPath, selected?: string) {
  if (!label(name) || !label(folder)) throw new Error('Use a name and a valid folder.')
  const { settings, raw } = readSettings(file)
  const entries = settings.groups.flatMap(group => group.projects)
  const machine = selected === undefined ? undefined : machineFor(settings, selected)?.name
  const local = (path: string) => resolve(projectPath(path))
  const next = new Map<ProjectEntry, string>()
  if (disk) {
    if (machine) throw new Error('--disk only changes paths on this computer.')
    const before = local(name)
    const after = local(folder)
    if (before === '/') throw new Error('Specify a drive or folder, not the filesystem root.')
    await requireFolder(after)
    for (const project of entries) {
      if (project.machine) continue
      const suffix = relative(before, local(project.path))
      if (suffix === '..' || suffix.startsWith('../') || isAbsolute(suffix)) continue
      next.set(project, shortPath(join(after, suffix)))
    }
  } else {
    const { project } = lookup(settings, name, 'rename', false, selected)
    if (!project) throw new Error('No matching project.')
    if (project.machine) {
      if (folder.split('/').includes('..') || !isAbsolute(folder)
        && (machineFor(settings, project.machine)?.via === 't3' || !folder.startsWith('~/'))) {
        throw new Error('Use an absolute remote path without parent references.')
      }
      next.set(project, projectPath(folder, project.machine))
    } else {
      await requireFolder(local(folder))
      next.set(project, shortPath(local(folder)))
    }
  }
  if (!next.size) throw new Error('No configured projects under that folder.')
  for (const [item, path] of next) {
    const key = projectPath(path, item.machine)
    const duplicate = entries.find(other => other !== item && other.machine === item.machine
      && projectPath(next.get(other) ?? other.path, other.machine) === key)
    if (duplicate) throw new Error(`That folder already belongs to "${duplicate.name}". Nothing changed.`)
    item.path = path
  }
  saveSettings(file, raw, settings)
  return `Updated ${next.size} project ${next.size === 1 ? 'path' : 'paths'}. No files moved.`
}

// Support quoted paths and arguments such as 'code --wait'. No expansion or shell syntax.
function editorArgs(value: string) {
  if (existsSync(value)) return [value]
  const words: string[] = []
  let word = ''
  let quote = ''
  for (const char of value) {
    if (quote && char === quote) quote = ''
    else if (!quote && (char === '"' || char === "'")) quote = char
    else if (!quote && /\s/.test(char)) {
      if (word) words.push(word)
      word = ''
    } else word += char
  }
  if (quote) throw new Error('Unclosed quote in the editor command.')
  if (word) words.push(word)
  return words
}

export function edit(file = configPath) {
  console.log(file)
  const value = process.env.VISUAL?.trim() || process.env.EDITOR?.trim()
  if (!value) return
  const [program, ...args] = editorArgs(value)
  if (!program) throw new Error('No editor command.')
  // Leave even an invalid file intact so the editor can repair it.
  if (!existsSync(file)) saveSettings(file, null, { groups: [] })
  const result = spawnSync(program, [...args, file], {
    shell: false, stdio: 'inherit', timeout: 60 * 60_000, killSignal: 'SIGKILL',
  })
  if (result.error || result.status !== 0) throw new Error('The editor failed. Check $VISUAL or $EDITOR.')
}
