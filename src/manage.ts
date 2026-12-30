import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { label, readSettings, type GroupEntry, type ProjectEntry } from './config.ts'
import { saveSettings } from './init.ts'
import { configPath } from './meta.ts'

type Action = 'rename' | 'move' | 'hide' | 'show'
interface Match {
  group: GroupEntry
  project?: ProjectEntry
}

const fold = (text: string) => text.normalize('NFC').toLowerCase()

function describe({ group, project }: Match) {
  return project ? `${group.name}/${project.name} (${project.path})` : `group "${group.name}"`
}

function unique(matches: Match[], name: string) {
  if (!matches.length) throw new Error(`No match for "${name}".`)
  if (matches.length > 1) throw new Error(`Several matches for "${name}": ` + matches.map(describe).join(', '))
  return matches[0]!
}

// Use the raw entries, including hidden ones. Never infer a project from its group alone.
function lookup(groups: GroupEntry[], name: string, action: Action, groupOnly: boolean) {
  const entries: Match[] = []
  for (const group of groups) {
    if (groupOnly || action === 'hide' || action === 'show') entries.push({ group })
    if (!groupOnly) for (const project of group.projects) entries.push({ group, project })
  }
  const query = fold(name)
  const exact = entries.filter(({ group, project }) => fold((project ?? group).name) === query
    || (project && (fold(group.name + '/' + project.name) === query || project.path === name)))
  return unique(exact.length ? exact : entries.filter(({ group, project }) =>
    fold((project ?? group).name).includes(query)), name)
}

export function change(action: Action, name: string, next = '', groupOnly = false, file = configPath) {
  if (!label(name) || ((action === 'rename' || action === 'move') && !label(next))) {
    throw new Error('Use a non-empty name without control characters.')
  }
  const { settings, raw } = readSettings(file)
  const { groups } = settings
  const { group, project } = lookup(groups, name, action, groupOnly)
  const entry = project ?? group
  let message: string
  if (action === 'rename') {
    if (!project) {
      const conflict = groups.find(other => other !== group && fold(other.name) === fold(next))
      if (conflict) throw new Error(`Group "${conflict.name}" already exists.`)
      group.initName ??= group.name
      if (group.initName === next) delete group.initName
    }
    message = `Renamed "${entry.name}" to "${next}".`
    entry.name = next
  } else if (action === 'move') {
    if (!project) throw new Error('Only projects can be moved.')
    const matches = groups.filter(item => fold(item.name) === fold(next))
    const target = matches.length ? unique(matches.map(group => ({ group })), next).group : { name: next, projects: [] }
    if (target === group) return `"${entry.name}" is already in "${group.name}".`
    if (!matches.length) groups.push(target)
    group.projects.splice(group.projects.indexOf(project), 1)
    target.projects.push(project)
    message = `Moved "${entry.name}" to "${target.name}".`
  } else {
    if (action === 'hide') entry.hidden = true
    else delete entry.hidden
    message = `${action === 'hide' ? 'Hid' : 'Unhid'} "${entry.name}".`
  }
  saveSettings(file, raw, settings)
  return message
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
