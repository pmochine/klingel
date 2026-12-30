import { catalog, type Settings } from '../src/config.ts'
import type { Workspace } from '../src/herdr.ts'
import { createOverview } from '../src/overview.ts'
import { parseThreads } from '../src/threads.ts'

// Invented data only. No installed CLI and no file in a project folder.
const samples = [
  ['Workshop', 'folding-plan', 'type-case', 'book-press', 'wood-type', 'caliper', 'northern-light', 'stamp', 'bone-folder', 'stencil'],
  ['Garden', 'sowing-calendar', 'bed-plan', 'rain-barrel', 'meadow-book', 'trellis', 'wild-pear', 'nest-box', 'cold-frame', 'herb-crate'],
  ['Sound', 'audio-track', 'rest-sign', 'waveform', 'sound-archive', 'radio-play', 'city-noise', 'field-recorder', 'microphone', 'echo-room'],
  ['Expedition', 'river-map', 'lighthouses', 'wind-gauge', 'contour-lines', 'an-unusually-long-name-for-the-survey-project-on-the-northern-coast-strip', 'travel-log', 'tide-table', 'compass', 'rest-stops'],
  ['Print studio', 'blueprint', 'color-wheel', 'type-atlas', 'fonts', 'paper-samples', 'binding', 'gravure', 'proof-print', 'light-table'],
  ['Ideas'],
] as const

export function example() {
  const settings: Settings = { port: 0, herdr: true, groups: samples.map(([name, ...labels], index) => ({
    name, session: 'sample-' + index,
    projects: labels.map((label, offset) => ({ name: label, path: `/sample/p${index * 9 + offset}`, t3: `t3-p${index * 9 + offset}` })),
  })) }
  const clock = Date.now()
  let now = clock - 8 * 60_000
  let offline = false
  let reads = 0

  const overview = createOverview(catalog(settings), {
    async readThreads(path) {
      reads++
      const n = Number(path.split('/p')[1])
      if (offline && n === 30) throw new Error('source offline')
      const count = n % 9 === 8 ? 0 : n % 4 === 1 ? 3 : 1
      return parseThreads(Array.from({ length: count }, (_, index) => {
        const id = `sample-${n}-${index}`
        const minutes = [2, 8, 24, 58, 170, 640, 2880, 18700, 73000][n % 9]!
          * (1 + Math.floor(n / 9) * 0.6) + index * 270
        const hostile = n === 21 && index === 2
        return {
          threadId: id,
          title: hostile ? '<img src=x onerror=alert(1)>' : ['Check the spacing', 'Match the colors', 'Adjust the print file'][index],
          status: [0, 1, 2, 11, 18, 19, 29, 36, 38].includes(n) && index === 0 ? 'running' : 'completed',
          settled: n % 9 === 7, snoozed: false,
          waitingForInput: [0, 10, 18, 28, 37].includes(n) && index === 0,
          link: hostile ? 'javascript:alert(1)' : 'https://app.t3.codes/threads/sample/' + id,
          updatedAt: new Date(clock - minutes * 60_000).toISOString(),
        }
      }))
    },
    async readSession(name): Promise<Workspace[]> {
      const group = Number(name.split('-')[1])
      return Array.from({ length: 9 }, (_, i) => ({
        id: 'w' + i, label: null, paths: [`/sample/p${group * 9 + i}`],
        state: [3, 9, 20, 30, 40].includes(group * 9 + i) ? 'to_review' : 'quiet',
      }))
    },
  }, () => now)
  return {
    settings, overview,
    live: () => ({ settings, overview, configError: false }),
    readCount: () => reads,
    async outage() {
      await overview.refresh()
      offline = true
      now = clock
      await overview.refresh()
    },
  }
}
