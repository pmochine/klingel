import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { demo } from '../src/demo.ts'
import { wrapFrontend } from '../src/frontend.ts'
import { packageName } from '../src/meta.ts'
import { serve } from '../src/server.ts'
import { workspace } from './workspace.ts'

// The sidebar is the real one. The window around it is a drawing with invented chats.
const viewport = { width: 1060, height: 620 }
const frame = { width: 1140, height: 740 }
const parentOrigin = 'http://window.test'
const output = resolve('docs/images')
const ffmpeg = existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg'
const now = Date.UTC(2026, 2, 15, 12)
const answer = 'No, full price items only.'
type Scheme = 'light' | 'dark'
type State = 'needs_input' | 'working' | 'quiet'
interface Point { x: number, y: number }
interface Shot { at: number, image: string }
interface Move { from: number, to: number, target: Point, click: boolean }
interface Caption { at: number, text: string, accent: string }
interface Film { shots: Shot[], moves: Move[], captions: Caption[], length: number }

async function film(page: Page, states: Map<string, State>): Promise<Film> {
  const shots: Shot[] = []
  const moves: Move[] = []
  const captions: Caption[] = []
  let tick = 0
  const list = page.frameLocator('#project-list')
  const row = (name: string) => list.locator('.row').filter({ hasText: name })
  const toggle = page.locator('[aria-controls=project-list]')
  async function take(hold: number) {
    const png = await page.screenshot({ caret: 'initial' })
    shots.push({ at: tick, image: png.toString('base64') })
    tick += hold
  }
  function say(text: string, accent: string) { captions.push({ at: tick, text, accent }) }
  // The pointer travels over the still picture. The next picture shows the result of the click.
  async function click(target: Locator, travel = 8) {
    const box = await target.boundingBox()
    assert.ok(box)
    const point = { x: box.x + Math.min(box.width / 2, 70), y: box.y + box.height / 2 }
    moves.push({ from: tick, to: tick + travel, target: point, click: true })
    tick += travel + 3
    await target.click()
    await page.mouse.move(700, 300)
  }
  async function change(name: string, state: State) {
    states.set(name, state)
    await page.frames().find(item => item.url().includes('?t3'))!
      .evaluate(() => { document.dispatchEvent(new Event('visibilitychange')) })
  }
  async function needs(count: string) {
    await list.locator('.lane h2[data-state=needs_input] .amount', { hasText: count }).waitFor()
  }

  await page.goto(parentOrigin + '/#/demo/Spring%20catalog-0')
  await needs('1')
  say('13 projects. ', 'One needs you.')
  await take(18)
  await click(list.locator('.lane').first().getByText('Business'))
  await row('Online shop').waitFor()
  say('Straight to ', 'the right chat.')
  await take(7)
  await click(row('Online shop'), 6)
  await page.getByText('Should the 20% discount').waitFor()
  await take(20)
  say('Answer, ', 'and carry on.')
  for (let size = 2; size < answer.length; size += 3) {
    await page.evaluate(text => { dispatchEvent(new CustomEvent('type', { detail: text })) }, answer.slice(0, size))
    await take(1)
  }
  await page.evaluate(text => { dispatchEvent(new CustomEvent('type', { detail: text })) }, answer)
  await take(5)
  await page.evaluate(() => { dispatchEvent(new Event('send')) })
  await take(6)
  await change('Online shop', 'working')
  await needs('0')
  say('The list ', 'keeps up.')
  await take(16)
  say('Need the room? ', 'Hide it.')
  await take(4)
  await click(toggle, 9)
  await page.locator('[aria-controls=project-list][aria-expanded=false]').waitFor()
  await take(14)
  await change('Kitchen', 'needs_input')
  await page.evaluate(() => { dispatchEvent(new CustomEvent('ring', { detail: 'Kitchen-0' })) })
  await toggle.locator('b').waitFor()
  say('The bell ', 'tells you who’s next.')
  await take(15)
  await click(toggle, 9)
  await needs('1')
  await list.locator('.lane').first().getByText('Home').waitFor()
  await take(12)
  say('A quiet project? ', 'Start a new chat.')
  await take(4)
  await click(list.locator('.lane').last().getByText('Travel'))
  await row('Packing list').waitFor()
  await take(6)
  await click(row('Packing list'), 6)
  await page.getByText('What should we build in').waitFor()
  await take(30)
  return { shots, moves, captions, length: tick }
}

async function compose(stage: Page, { shots, moves, captions, length }: Film, folder: string) {
  await stage.setContent(`<!doctype html>
    <style>
      body { margin:0; width:100vw; height:100vh; overflow:hidden; display:flex; flex-direction:column; align-items:center;
        background:radial-gradient(ellipse at 8% 0%, #347684, transparent 60%),
          radial-gradient(ellipse at 98% 95%, #123943, transparent 65%), #1f5560 }
      header { height:82px; display:flex; align-items:center; color:#fffdf6;
        font:600 32px/1.2 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; letter-spacing:-.7px }
      strong { font-weight:650; color:#ffca60 }
      main { position:relative; border-radius:13px; overflow:hidden;
        box-shadow:0 16px 32px #04202959, 0 3px 8px #04202933, 0 0 0 1px #ffffff38 }
      img { display:block; width:${viewport.width}px; height:${viewport.height}px }
      [hidden] { display:none !important }
      #pointer { position:absolute; width:22px; height:30px; transform-origin:2px 2px; filter:drop-shadow(0 1px 2px #0006) }
      #ring { position:absolute; width:34px; height:34px; translate:-50% -50%; border-radius:50%; box-sizing:border-box;
        border:3px solid #f0b43c; background:#f0b43c40 }
    </style>
    <header>${captions.map(({ text, accent }) => `<span hidden>${text}<strong>${accent}</strong></span>`).join('')}</header>
    <main>${shots.map(({ image }) => `<img hidden src="data:image/png;base64,${image}" alt="">`).join('')}
      <div id="ring" hidden></div>
      <svg id="pointer" viewBox="0 0 22 30"><path d="M2 2v21l5-4.600 3.200 7.600 3.600-1.500-3.200-7.400H18Z" fill="#111" stroke="#fff" stroke-width="1.700" stroke-linejoin="round"/></svg>
    </main>`)
  await stage.evaluate(() => Promise.all(Array.from(document.images, image => image.decode())))

  const start = { x: 640, y: 330 }
  let previous = ''
  let still = ''
  for (let tick = 0; tick < length; tick++) {
    const file = join(folder, `${tick}.png`)
    const shot = shots.findLastIndex(item => item.at <= tick)
    const caption = captions.findLastIndex(item => item.at <= tick)
    const index = moves.findLastIndex(move => move.from <= tick)
    const move = moves[index]
    const origin = moves[index - 1]?.target ?? start
    const part = move ? Math.min(1, (tick - move.from) / (move.to - move.from)) : 0
    const ease = part * part * (3 - 2 * part)
    const point = move
      ? { x: origin.x + (move.target.x - origin.x) * ease, y: origin.y + (move.target.y - origin.y) * ease }
      : start
    const press = !!move && tick >= move.to && tick < move.to + 3
    const key = [shot, caption, point.x, point.y, press].join()
    if (still === key) {
      linkSync(previous, file)
      continue
    }
    await stage.evaluate(({ shot, caption, point, press }) => {
      document.querySelectorAll('header span').forEach((node, i) => { node.toggleAttribute('hidden', i !== caption) })
      Array.from(document.images).forEach((image, i) => { image.hidden = i !== shot })
      const pointer = document.getElementById('pointer')!
      pointer.style.left = point.x - 2 + 'px'
      pointer.style.top = point.y - 2 + 'px'
      pointer.style.scale = press ? '.88' : '1'
      const ring = document.getElementById('ring')!
      ring.hidden = !press
      ring.style.left = point.x + 'px'
      ring.style.top = point.y + 'px'
    }, { shot, caption, point, press })
    await stage.screenshot({ path: file })
    still = key
    previous = file
  }
}

function animate(folder: string, file: string) {
  const input = join(folder, '%d.png')
  const palette = join(folder, 'palette.png')
  const scale = `scale=${frame.width * 1.5}:${frame.height * 1.5}:flags=lanczos`
  function run(args: string[]) {
    execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-framerate', '10', '-i', input, ...args],
      { shell: false, timeout: 120_000, maxBuffer: 1024 * 1024 })
  }
  run(['-vf', scale + ',palettegen=stats_mode=diff', '-frames:v', '1', palette])
  run(['-i', palette, '-lavfi', `[0:v]${scale}[v];[v][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
    '-loop', '0', file])
  assert.ok(statSync(file).size < 5_000_000, 'GIF exceeds 5 MB')
}

async function pictures(browser: Browser, origin: string, scheme: Scheme) {
  const folder = mkdtempSync(join(tmpdir(), 'pictures-'))
  const context = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 2, locale: 'en-GB' })
  const states = new Map<string, State>()
  const html = wrapFrontend(workspace(scheme), Number(new URL(origin).port))
  try {
    const page = await context.newPage()
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === parentOrigin) return route.fulfill({ contentType: 'text/html', body: html })
      // The real server asks T3 Code to open the folder. Here the drawn window does it.
      if (url.origin === origin && url.pathname === '/api/open') {
        const { id } = request.postDataJSON()
        const name = invented.overview.snapshot().groups.flatMap(group => group.projects).find(project => project.id === id)!.name
        await route.fulfill({ status: 204 })
        return page.evaluate(name => { dispatchEvent(new CustomEvent('fresh', { detail: name })) }, name)
      }
      if (url.origin !== origin || request.method() !== 'GET') return route.abort()
      // The invented folders do not exist on this disk.
      if (url.pathname.startsWith('/api/connected/')) return route.fulfill({ json: { connected: true } })
      if (!['/', '/app.js', '/api/projects'].includes(url.pathname)) return route.continue()
      const response = await route.fetch()
      if (url.pathname === '/api/projects') {
        const data = await response.json()
        for (const project of data.groups.flatMap((group: { projects: object[] }) => group.projects)) {
          // T3 Code reports these IDs for real projects.
          if (!project.threads.length) project.draft = 't3code://new/draft?environmentId=demo&projectId=' + project.id
          const state = states.get(project.name)
          if (!state) continue
          project.state = project.threads[0].state = state
          project.updatedAt = project.threads[0].updatedAt = new Date(now).toISOString()
        }
        return route.fulfill({ response, json: data })
      }
      const headers = response.headers()
      headers['content-security-policy'] = headers['content-security-policy']!.replace('t3code://app', parentOrigin)
      return route.fulfill({ response, headers, body: (await response.text()).replace('t3code://app', parentOrigin) })
    })
    page.setDefaultTimeout(7500)
    await page.clock.setFixedTime(new Date(now))
    const scenes = await film(page, states)
    const stage = await context.newPage()
    await stage.setViewportSize(frame)
    await compose(stage, scenes, folder)
    const base = join(output, packageName + '-' + scheme)
    const animation = join(folder, 'preview.gif')
    animate(folder, animation)
    copyFileSync(join(folder, '4.png'), base + '.png')
    copyFileSync(animation, base + '.gif')
    console.log(`${scheme} GIF, ${scenes.length / 10} s, ${statSync(animation).size} bytes`)
  } finally {
    await context.close()
    rmSync(folder, { recursive: true, force: true })
  }
}

mkdirSync(output, { recursive: true })
const invented = demo(() => now)
invented.settings.t3Frontend = true
await invented.overview.refresh()
const server = await serve({ live: () => invented, port: 0, linksOnly: false, open: async () => {} })
try {
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  const browser = await chromium.launch()
  try {
    await Promise.all((['light', 'dark'] as const).map(scheme => pictures(browser, origin, scheme)))
  } finally {
    await browser.close()
  }
} finally {
  invented.overview.stop()
  server.close()
  server.closeAllConnections()
}
