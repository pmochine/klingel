import { basename } from 'node:path'
import { catalog, type Settings } from './config.ts'
import type { Workspace } from './herdr.ts'
import type { Live } from './live.ts'
import { createOverview } from './overview.ts'
import { parseThreads } from './threads.ts'

// Invented projects only. The demo runs no command and reads no file of the user.
interface Chat {
  title: string
  state: 'needs_input' | 'working' | 'to_review' | 'quiet'
  minutes: number
}

const chat = (title: string, state: Chat['state'], minutes: number): Chat => ({ title, state, minutes })

const sample: Record<string, Record<string, Chat[]>> = {
  Business: {
    'Online shop': [chat('Weekend discount', 'needs_input', 3)],
    'Spring catalog': [chat('Choose cover photos', 'working', 1), chat('Update prices', 'quiet', 190)],
    Newsletter: [chat('April offers', 'to_review', 26)],
    'Gift cards': [chat('Birthday designs', 'quiet', 4_300)],
  },
  Community: {
    'Summer fair': [chat('Plan the stalls', 'working', 8), chat('Print the schedule', 'to_review', 55)],
    'Food drive': [chat('Find a drop-off point', 'quiet', 41)],
    'Book club': [chat('Next month’s book', 'quiet', 1_500)],
    'Local map': [],
  },
  Home: {
    Kitchen: [chat('Compare paint colors', 'to_review', 130)],
    Garden: [chat('Plan the flower beds', 'quiet', 9_000)],
    'Family album': [],
  },
  Travel: {
    'Rail trip': [chat('Check train times', 'quiet', 600)],
    'Packing list': [],
  },
}

export function demo(now = Date.now): Live {
  const start = now()
  const settings: Settings = {
    herdr: true,
    groups: Object.entries(sample).map(([name, projects]) => ({
      name, session: name,
      projects: Object.keys(projects).map(project => ({ name: project, session: name, path: `/demo/${name}/${project}` })),
    })),
  }
  const chats = new Map(Object.values(sample).flatMap(projects => Object.entries(projects)))
  const sources = {
    async readThreads(path: string) {
      const project = basename(path)
      return parseThreads((chats.get(project) ?? []).map((item, index) => ({
        threadId: `${project}-${index}`,
        title: item.title,
        link: `https://app.t3.codes/threads/demo/${encodeURIComponent(project)}-${index}`,
        status: item.state === 'working' ? 'running' : 'completed',
        waitingForInput: item.state === 'needs_input',
        settled: false,
        snoozed: false,
        updatedAt: new Date(start - item.minutes * 60_000).toISOString(),
      })))
    },
    // Only herdr reports "to review", so the demo pretends to have it.
    async readSession(name: string): Promise<Workspace[]> {
      return Object.entries(sample[name] ?? {})
        .filter(([, list]) => list.some(item => item.state === 'to_review'))
        .map(([project]) => ({ id: project, label: project, paths: [`/demo/${name}/${project}`], state: 'to_review' }))
    },
  }
  const state: Live = {
    settings, overview: createOverview(catalog(settings), sources, now), configError: false,
    editor: {
      memory: true,
      save(draft) {
        state.settings = draft
        state.overview = createOverview(catalog(draft), sources, now)
      },
    },
  }
  return state
}
