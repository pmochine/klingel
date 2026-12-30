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
  Studio: {
    'paper-kite': [chat('Pick the export format', 'needs_input', 3), chat('Tidy up the color tokens', 'quiet', 190)],
    'lantern-web': [chat('Rebuild the pricing page', 'working', 1)],
    'press-kit': [chat('Draft the release notes', 'to_review', 26)],
    'type-specimens': [chat('Add the italic samples', 'quiet', 4_300)],
  },
  'Open source': {
    tidepool: [chat('Fix the flaky date test', 'working', 8), chat('Review the plugin API', 'to_review', 55)],
    'moss-cli': [chat('Should --force skip the prompt?', 'needs_input', 41)],
    'quiet-queue': [chat('Upgrade the test runner', 'quiet', 1_500)],
    'field-notes': [],
  },
  'Home lab': {
    'greenhouse-pi': [chat('Graph the soil sensors', 'to_review', 130)],
    'backup-owl': [chat('Rotate old snapshots', 'quiet', 9_000)],
    'router-garden': [],
  },
  Experiments: {
    'tiny-synth': [chat('Try a softer filter', 'quiet', 600)],
    'map-doodles': [],
  },
}

export function demo(now = Date.now): Live {
  const start = now()
  const settings: Settings = {
    herdr: true,
    groups: Object.entries(sample).map(([name, projects]) => ({
      name, session: name,
      projects: Object.keys(projects).map(project => ({ name: project, path: '/demo/' + project })),
    })),
  }
  const chats = new Map(Object.values(sample).flatMap(projects => Object.entries(projects)))
  const overview = createOverview(catalog(settings), {
    async readThreads(path) {
      const project = path.slice('/demo/'.length)
      return parseThreads((chats.get(project) ?? []).map((item, index) => ({
        threadId: `${project}-${index}`,
        title: item.title,
        link: `https://app.t3.codes/threads/demo/${project}-${index}`,
        status: item.state === 'working' ? 'running' : 'completed',
        waitingForInput: item.state === 'needs_input',
        settled: false,
        snoozed: false,
        updatedAt: new Date(start - item.minutes * 60_000).toISOString(),
      })))
    },
    // Only herdr reports "to review", so the demo pretends to have it.
    async readSession(name): Promise<Workspace[]> {
      return Object.entries(sample[name] ?? {})
        .filter(([, list]) => list.some(item => item.state === 'to_review'))
        .map(([project]) => ({ id: project, label: project, paths: ['/demo/' + project], state: 'to_review' }))
    },
  }, now)
  return { settings, overview, configError: false }
}
