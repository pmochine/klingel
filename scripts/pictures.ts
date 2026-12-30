import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { demo } from '../src/demo.ts'
import { packageName } from '../src/meta.ts'
import { serve } from '../src/server.ts'

const viewport = { width: 948, height: 532 }
const frame = { width: 1024, height: 656 }
const captions = [
  { at: 0, text: '13 projects. ', accent: 'One needs you.' },
  { at: 19, text: 'Tap ', accent: 'Online shop.' },
  { at: 32, text: 'The right chat opens in ', accent: 'T3 Code.' },
  { at: 75, text: 'Back to ', accent: 'all 13 projects.' },
]
const output = resolve('docs/images')
const ffmpeg = existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg'
const now = Date.UTC(2026, 2, 15, 12)
type Scheme = 'light' | 'dark'
interface Shot {
  at: number
  image: string
  tap?: { x: number, y: number }
}

// Capture the real UI. The frame and touch indicator live on a separate, offline page.
async function capture(page: Page, origin: string) {
  const shots: Shot[] = []
  async function take(at: number, target?: Locator, dot = false) {
    let tap
    if (target) {
      const box = await target.boundingBox()
      assert.ok(box)
      // Ring the waiting dot without covering the name.
      const position = { x: dot ? 14 : box.width / 2, y: box.height / 2 }
      tap = { x: box.x + position.x, y: box.y + position.y }
      await target.tap({ position })
      // Let the browser's native tap highlight disappear.
      await page.waitForTimeout(350)
    }
    const png = await page.screenshot({ caret: 'initial' })
    shots.push({ at, image: png.toString('base64'), tap })
  }
  await page.clock.setFixedTime(new Date(now))
  await page.goto(origin)
  await page.locator('#badge:visible').waitFor()
  await page.locator('.row').first().waitFor()
  await take(0)
  const waiting = page.locator('.row[data-state=needs_input]')
  assert.equal(await waiting.count(), 1)
  assert.equal(await waiting.locator('.name').textContent(), 'Online shop')
  await take(32, waiting, true)
  await page.locator('#demo-chat').waitFor()
  assert.match(await page.locator('#demo-chat').innerText(), /opens in T3 Code[\s\S]*items already on sale/)
  await take(75, page.locator('#demo-chat .close'))
  await page.locator('#demo-chat').waitFor({ state: 'hidden' })
  await take(85, page.locator('#view-all'))
  assert.equal(await page.locator('details .row:visible').count(), 13)
  assert.ok(await page.locator('details .row').evaluateAll(rows => rows.every(row => row.getBoundingClientRect().bottom <= innerHeight)))
  return shots
}

async function compose(stage: Page, shots: Shot[], folder: string) {
  await stage.setContent(`<!doctype html>
    <style>
      body { margin:0; width:100vw; height:100vh; overflow:hidden; display:flex; flex-direction:column; align-items:center;
        background:radial-gradient(ellipse at 8% 0%, #347684, transparent 60%),
          radial-gradient(ellipse at 98% 95%, #123943, transparent 65%), #1f5560 }
      svg { position:absolute; inset:0 }
      header { position:relative; height:86px; display:flex; align-items:center; color:#fffdf6;
        font:600 31px/1.2 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; letter-spacing:-.7px }
      strong { font-weight:650; color:#ffca60 }
      main { position:relative; border-radius:17px; overflow:hidden;
        box-shadow:0 16px 32px #04202959, 0 3px 8px #04202933, 0 0 0 1px #ffffff38 }
      img { display:block; width:${viewport.width}px; height:${viewport.height}px }
      img[hidden] { display:none }
      #tap { position:absolute; pointer-events:none; border-radius:50%; box-sizing:border-box;
        translate:-50% -50%; border:3px solid #f0b43c; background:#f0b43c47;
        box-shadow:0 0 0 1px #5c39004d, 0 2px 6px #0002 }
    </style>
    <svg width="${frame.width}" height="${frame.height}" fill="none" stroke="#f0b43c">
      <circle cx="-24" cy="698" r="141" stroke-width="23"/>
      <circle cx="-24" cy="698" r="164" stroke-opacity=".55" stroke-width="1.5"/>
      <g stroke-width="1.5">
        <circle cx="1024" cy="-12" r="84" stroke-opacity=".85"/>
        <circle cx="1024" cy="-12" r="108" stroke-opacity=".55"/>
        <circle cx="1024" cy="-12" r="132" stroke-opacity=".3"/>
      </g>
      <circle cx="922" cy="23.5" r="6" fill="#f0b43c"/>
    </svg>
    <header>${captions.map(({ text, accent }) => `<span hidden>${text}<strong>${accent}</strong></span>`).join('')}</header>
    <main>${shots.map(({ image }) => `<img hidden src="data:image/png;base64,${image}" alt="">`).join('')}
      <div id="tap" hidden></div>
    </main>`)
  await stage.evaluate(() => Promise.all(Array.from(document.images, image => image.decode())))

  // Hold the question for 4.3 seconds. Reuse still frames between touches.
  let previous = ''
  let still = ''
  for (let tick = 0; tick < 105; tick++) {
    const file = join(folder, `${tick}.png`)
    const index = shots.findLastIndex(shot => shot.at <= tick)
    const caption = captions.findLastIndex(item => item.at <= tick)
    const key = `${index}-${caption}`
    // Finish each pulse before the next screen replaces the target.
    const touch = shots.find(shot => shot.tap && tick >= shot.at - 6 && tick < shot.at)
    const lift = [12, 5, 1][tick] ?? 0
    if (!touch && !lift && still === key) {
      linkSync(previous, file)
      continue
    }
    await stage.evaluate(({ index, caption, point, step, lift }) => {
      document.querySelectorAll('header span').forEach((node, i) => { node.toggleAttribute('hidden', i !== caption) })
      document.querySelector('main')!.style.top = lift + 'px'
      Array.from(document.images).forEach((image, i) => { image.hidden = i !== index })
      const marker = document.getElementById('tap')!
      marker.hidden = !point
      if (!point) return
      const size = [54, 46, 36, 27, 24, 36][step]!
      Object.assign(marker.style, {
        left: point.x + 'px', top: point.y + 'px', width: size + 'px', height: size + 'px',
        opacity: [0.3, 0.5, 0.75, 0.95, 1, 0.65][step],
      })
    }, { index, caption, point: touch?.tap, step: tick - (touch?.at ?? 0) + 6, lift })
    await stage.screenshot({ path: file })
    still = touch || lift ? '' : key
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
  assert.ok(statSync(file).size < 3_000_000, 'GIF exceeds 3 MB')
}

async function pictures(browser: Browser, origin: string, scheme: Scheme) {
  const folder = mkdtempSync(join(tmpdir(), 'pictures-'))
  const context = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: true, deviceScaleFactor: 2, locale: 'en-GB' })
  try {
    await context.route('**/*', route => {
      const request = route.request()
      return new URL(request.url()).origin === origin && request.method() === 'GET' ? route.continue() : route.abort()
    })
    const shots = await capture(await context.newPage(), origin)
    const stage = await context.newPage()
    await stage.setViewportSize(frame)
    await compose(stage, shots, folder)
    const base = join(output, packageName + '-' + scheme)
    const animation = join(folder, 'preview.gif')
    animate(folder, animation)
    copyFileSync(join(folder, '4.png'), base + '.png')
    copyFileSync(animation, base + '.gif')
    console.log(`${scheme} GIF, ${statSync(animation).size} bytes`)
  } finally {
    await context.close()
    rmSync(folder, { recursive: true, force: true })
  }
}

mkdirSync(output, { recursive: true })
const invented = demo(() => now)
const server = await serve({ live: () => invented, port: 0, demo: true })
try {
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const browser = await chromium.launch()
  try {
    for (const scheme of ['light', 'dark'] as const) {
      await pictures(browser, 'http://127.0.0.1:' + address.port, scheme)
    }
  } finally {
    await browser.close()
  }
} finally {
  server.close()
  server.closeAllConnections()
}
