import { readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { configPath, defaultPort } from './meta.ts'
import { projectPath } from './paths.ts'
import { validSession } from './run.ts'

interface Entry {
  name: string
  /** herdr session. Only used when "herdr" is true. */
  session?: string
  order?: number
  hidden?: boolean
  open?: 't3' | 'herdr'
}

export interface ProjectEntry extends Entry {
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
  herdr?: boolean
  cmux?: boolean
  hosts?: string[]
  allowedLogins?: string[]
  groups: GroupEntry[]
}

export interface Project {
  name: string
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
  return typeof value === 'string' && value.trim().length > 0 && !/\p{Cc}/u.test(value)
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

function validate(value: unknown): asserts value is Settings {
  require_(record(value) && Array.isArray(value.groups), 'the file needs a "groups" list')
  const port = value.port === undefined ? defaultPort : value.port
  require_(typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535, 'port must be between 1 and 65535')
  require_(optionalBoolean(value.herdr), 'herdr must be true or false')
  require_(optionalBoolean(value.cmux), 'cmux must be true or false')
  require_(value.hosts === undefined || (Array.isArray(value.hosts) && value.hosts.every(host)), 'hosts must list host names, optionally with a port')
  require_(value.allowedLogins === undefined || (Array.isArray(value.allowedLogins)
    && value.allowedLogins.every(login => label(login) && !/[,\s]/.test(login))), 'allowedLogins must list single logins')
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
  const blocked = new Set<string>()
  const groups = ordered(settings.groups).map(group => ({
    name: group.name,
    hidden: group.hidden === true,
    projects: ordered(group.projects).map((project): Project => {
      const path = projectPath(project.path)
      if (group.hidden || project.hidden) blocked.add(path)
      return {
        name: project.name, path,
        session: herdr ? project.session ?? group.session : undefined,
        workspace: herdr ? project.workspace : undefined,
        ...(project.t3 && { t3: project.t3 }),
        opens: herdr ? project.open ?? group.open ?? 't3' : 't3',
      }
    }),
  }))
  const visible = new Map<string, Project>()
  return groups.filter(group => !group.hidden).map(group => ({
    name: group.name,
    projects: group.projects.filter(project => {
      if (blocked.has(project.path)) return false
      const first = visible.get(project.path)
      if (!first) {
        visible.set(project.path, project)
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
