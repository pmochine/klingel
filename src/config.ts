import { readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { isAbsolute } from 'node:path'
import { configPath, defaultPort } from './meta.ts'
import { projectKey, projectPath } from './paths.ts'
import { validSession } from './run.ts'

interface Entry {
  name: string
  /** herdr session. Only used when "herdr" is true. */
  session?: string
  order?: number
  hidden?: boolean
  open?: 't3' | 'herdr'
}

export interface SshMachine {
  via?: 'ssh'
  name: string
  host: string
  /** Optional T3 environment ID when no chat on this machine has supplied one. */
  environment?: string
}

export interface LinkedMachine {
  via: 't3'
  name: string
  environment: string
  host?: never
}

export type Machine = SshMachine | LinkedMachine

export interface ProjectEntry extends Entry {
  machine?: string
  path: string
  workspace?: string
  /** T3 project id, so that a phone can open a project that has no chat yet. */
  t3?: string
}

export interface GroupEntry extends Entry {
  projects: ProjectEntry[]
  /** Original group name, so init can still put new siblings here after a rename. */
  initName?: string
}

export interface Settings {
  port?: number
  t3Port?: number
  t3Frontend?: boolean
  /** Add new local T3 projects to this file while the page is in use. */
  t3Projects?: boolean
  herdr?: boolean
  cmux?: boolean
  hosts?: string[]
  allowedLogins?: string[]
  machines?: Machine[]
  groups: GroupEntry[]
}

export interface Project {
  name: string
  machine?: Machine
  path: string
  session?: string
  workspace?: string
  t3?: string
  opens: 't3' | 'herdr'
}

export interface Group {
  name: string
  projects: Project[]
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)
}

/** Dynamic fields in terminal output must stay on their own line. */
export function clean(text: string) {
  return text.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '?')
}

function require_(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ConfigError(message)
}

export class ConfigError extends Error {}

const optionalBoolean = (value: unknown) => value === undefined || typeof value === 'boolean'

function entry(value: unknown, where: string): asserts value is Record<string, unknown> {
  require_(record(value) && label(value.name), where + '.name must be a non-empty string')
  require_(value.session === undefined || (label(value.session) && validSession(value.session)), where + '.session is not a session name')
  require_(value.order === undefined || Number.isFinite(value.order), where + '.order must be a number')
  require_(optionalBoolean(value.hidden), where + '.hidden must be true or false')
  require_(value.open === undefined || value.open === 't3' || value.open === 'herdr', where + '.open must be "t3" or "herdr"')
}

function host(value: unknown) {
  if (!label(value)) return false
  const [name, port, ...extra] = value.split(':')
  return !extra.length && !!name && name.split('.').every(part => /^[a-z\d][a-z\d-]{0,62}$/i.test(part))
    && (port === undefined || (/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535))
}

// Only a single SSH destination. Ports, keys, jump hosts and other options belong in SSH config.
export function sshHost(value: unknown): value is string {
  if (!label(value) || value.length > 255) return false
  const parts = value.split('@')
  if (parts.length > 2 || (parts.length === 2 && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(parts[0]!))) return false
  const host = parts.at(-1)!
  return /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(host) || (/^[a-fA-F0-9:.]+$/.test(host) && isIP(host) === 6)
}

export const fold = (text: string) => text.normalize('NFC').toLowerCase()

/** The reserved CLI selector "local" means the computer running this process. */
export function machineFor(settings: Settings, name: string): Machine | undefined {
  if (fold(name) === 'local') return undefined
  const machine = settings.machines?.find(item => fold(item.name) === fold(name))
  if (!machine) throw new Error(`Unknown machine "${name}". Add it to the machines list in the configuration.`)
  return machine
}

function validate(value: unknown): asserts value is Settings {
  require_(record(value) && Array.isArray(value.groups), 'the file needs a "groups" list')
  const port = value.port === undefined ? defaultPort : value.port
  require_(typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535, 'port must be between 1 and 65535')
  require_(value.t3Port === undefined || (typeof value.t3Port === 'number' && Number.isInteger(value.t3Port)
    && value.t3Port >= 1 && value.t3Port <= 65535), 't3Port must be between 1 and 65535')
  require_(optionalBoolean(value.t3Frontend), 't3Frontend must be true or false')
  require_(optionalBoolean(value.t3Projects), 't3Projects must be true or false')
  require_(optionalBoolean(value.herdr), 'herdr must be true or false')
  require_(optionalBoolean(value.cmux), 'cmux must be true or false')
  require_(value.hosts === undefined || (Array.isArray(value.hosts) && value.hosts.every(host)), 'hosts must list host names, optionally with a port')
  require_(value.allowedLogins === undefined || (Array.isArray(value.allowedLogins)
    && value.allowedLogins.every(login => label(login) && !/[,\s]/.test(login))), 'allowedLogins must list single logins')
  const machines = new Set<string>()
  const linked = new Set<string>()
  if (value.machines !== undefined) {
    require_(Array.isArray(value.machines), 'machines must be a list')
    const used = new Set(['local'])
    value.machines.forEach((machine: unknown, i) => {
      const where = `machines[${i}]`
      require_(record(machine) && label(machine.name) && machine.name.length <= 120
        && machine.name === machine.name.trim(), where + '.name is invalid')
      require_(!used.has(fold(machine.name)), where + '.name must be unique and cannot be "local"')
      used.add(fold(machine.name))
      if (machine.via === 't3') {
        require_(machine.host === undefined && machine.environment !== undefined, where + ' needs a T3 environment and no SSH host')
        linked.add(machine.name)
      } else {
        require_(machine.via === undefined || machine.via === 'ssh', where + '.via must be "ssh" or "t3"')
        require_(sshHost(machine.host), where + '.host must be an SSH host or alias')
      }
      require_(machine.environment === undefined || (typeof machine.environment === 'string'
        && /^[\w:-][\w.:-]{0,255}$/.test(machine.environment)), where + '.environment is not a T3 environment id')
      machines.add(machine.name)
    })
  }
  const names = new Set<string>()
  value.groups.forEach((group: unknown, g) => {
    const where = `groups[${g}]`
    entry(group, where)
    require_(group.initName === undefined || label(group.initName), where + '.initName must be a non-empty string')
    require_(Array.isArray(group.projects), where + '.projects must be a list')
    require_(!names.has(group.name as string), where + '.name is used twice')
    names.add(group.name as string)
    group.projects.forEach((project: unknown, p) => {
      const at = `${where}.projects[${p}]`
      entry(project, at)
      require_(label(project.path) && (isAbsolute(project.path) || project.path.startsWith('~/')), at + '.path must be absolute or start with ~/')
      if (project.machine !== undefined) {
        require_(typeof project.machine === 'string' && machines.has(project.machine), at + '.machine must name a configured machine')
        if (linked.has(project.machine)) require_(isAbsolute(project.path) && typeof project.t3 === 'string'
          && project.t3.length <= 256, at + ' needs a T3 project id and an absolute path')
        require_(!project.path.split('/').includes('..') && project.path.length <= 4096, at + '.path is not a valid remote path')
      }
      require_(project.workspace === undefined || label(project.workspace), at + '.workspace must be a non-empty string')
      require_(project.t3 === undefined || (typeof project.t3 === 'string' && /^[\w:-]+$/.test(project.t3)), at + '.t3 is not a project id')
    })
  })
}

export function parseSettings(raw: string): Settings {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new ConfigError('the file is not valid JSON')
  }
  validate(value)
  return value
}

/** A missing file is an empty configuration with raw === null. */
export function readSettings(file = configPath): { settings: Settings, raw: string | null } {
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (record(error) && error.code === 'ENOENT') return { settings: { groups: [] }, raw: null }
    throw new ConfigError('Cannot read ' + file)
  }
  try {
    return { settings: parseSettings(raw), raw }
  } catch (error) {
    throw new ConfigError(`Invalid configuration in ${file}: ${(error as Error).message}`)
  }
}

export function ordered<T extends { order?: number }>(entries: T[]) {
  return entries.toSorted((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
}

/** The visible projects. A hidden entry also blocks every other entry with the same folder. */
export function catalog(settings: Settings): Group[] {
  const herdr = settings.herdr === true
  const machines = new Map(settings.machines?.map(machine => [machine.name, machine]))
  const blocked = new Set<string>()
  const groups = ordered(settings.groups).map(group => ({
    name: group.name,
    hidden: group.hidden === true,
    projects: ordered(group.projects).map((project): Project => {
      const machine = project.machine === undefined ? undefined : machines.get(project.machine)
      if (project.machine !== undefined && !machine) throw new ConfigError('Unknown project machine')
      const path = projectPath(project.path, project.machine)
      if (group.hidden || project.hidden) blocked.add(projectKey(path, project.machine))
      const localSession = herdr && !machine
      return {
        name: project.name, path, ...(machine && { machine }),
        session: localSession ? project.session ?? group.session : undefined,
        workspace: localSession ? project.workspace : undefined,
        ...(project.t3 && { t3: project.t3 }),
        opens: localSession ? project.open ?? group.open ?? 't3' : 't3',
      }
    }),
  }))
  const visible = new Map<string, Project>()
  return groups.filter(group => !group.hidden).map(group => ({
    name: group.name,
    projects: group.projects.filter(project => {
      const key = projectKey(project.path, project.machine?.name)
      if (blocked.has(key)) return false
      const first = visible.get(key)
      if (!first) {
        visible.set(key, project)
        return true
      }
      // The first name and group stay. A duplicate may still add the herdr session.
      if (!first.session && project.session) {
        first.session = project.session
        first.workspace ??= project.workspace
      }
      return false
    }),
  }))
}
