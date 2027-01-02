import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Browser, BrowserContextOptions, Page } from 'playwright'
import { languages } from '../public/languages.js'
import { demo } from '../src/demo.ts'
import { commandName, productName } from '../src/meta.ts'
import { fixed } from '../src/live.ts'
import { serve } from '../src/server.ts'
import { checkDisks, diskExample } from './browser-disks.ts'
import { checkFrontend } from './browser-frontend.ts'
import { checkMachines, machineExample } from './browser-machines.ts'
import { editByKeyboard, editByTouch } from './editing.ts'
import { example } from './example.ts'
import { checkDialogs, checkNavigation, checkSilence, checkSlowOpen } from './interactions.ts'
import { checkLanguages, checkThemes } from './preferences.ts'
import { unfold } from './unfold.ts'

// Chromium and WebKit, phone and desktop, light and dark. Invented data only.
const useWebKit = process.argv.includes('--webkit')
// A repository-local WebKit is used when present.
if (useWebKit && existsSync('.local/browsers')) process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve('.local/browsers')
const { chromium, webkit, devices } = await import('playwright')
const pictures = resolve('.local/screenshots')
process.env.TMPDIR = resolve('.local/tmp')
mkdirSync(process.env.TMPDIR, { recursive: true })
mkdirSync(pictures, { recursive: true })

const sample = example()
await sample.outage()
const opened: string[] = []
const server = await serve({ live: sample.live, port: 0, open: async path => {
  opened.push(path)
  if (path === '/sample/p17') throw new Error('sample')
} })
const invented = demo()
const demoServer = await serve({ live: () => invented, port: 0, demo: true })
const nothing = await serve({ live: fixed({ groups: [] }), port: 0 })
const addressOf = (running: typeof server) => {
  const address = running.address()
  assert.ok(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}
const origin = addressOf(server)

async function checkFocus(page: Page, selector: string) {
  assert.ok(await page.evaluate(selector => {
    const node = document.activeElement
    if (!node?.matches(selector)) return false
    const style = getComputedStyle(node.closest('.search') ?? node)
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2
  }, selector), 'No visible focus on ' + selector)
}

/** No horizontal overflow. Touch targets are 44 px on a phone, rows are 32 px with a mouse. */
async function checkLayout(page: Page, touch: number) {
  const result = await page.evaluate(touch => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    small: Array.from(document.querySelectorAll('button, a, input')).filter(node => {
      const rect = node.getBoundingClientRect()
      return rect.width && (rect.height < touch || rect.width < touch)
    }).map(node => node.outerHTML.slice(0, 100)),
  }), touch)
  assert.ok(result.overflow <= 0, 'Horizontal overflow of ' + result.overflow + ' px')
  assert.deepEqual(result.small, [])
}

async function context(browser: Browser, target: string, options: BrowserContextOptions, errors: string[]) {
  const created = await browser.newContext({ locale: 'en-GB', reducedMotion: 'reduce', ...options })
  await created.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === target) return route.continue()
    errors.push('External request ' + url.origin)
    return route.abort()
  })
  const page = await created.newPage()
  // The desktop Safari preset sets the user agent but keeps the host platform on Linux.
  if (options.userAgent?.includes('Macintosh')) {
    await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }))
  }
  page.setDefaultTimeout(5_000)
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', error => errors.push(error.message))
  return { created, page }
}

async function inspect(browser: Browser, width: number, colorScheme: 'dark' | 'light') {
  const mobile = width === 390
  const touch = mobile ? 44 : 28
  const label = browser.browserType().name() + '-' + width + '-' + colorScheme
  const options: BrowserContextOptions = {
    ...(mobile ? devices['iPhone 14'] : devices['Desktop Safari']),
    viewport: { width, height: mobile ? 844 : 900 }, colorScheme,
  }
  // Playwright adds an inline style for WebKit screenshots, which the strict CSP blocks.
  // Chromium takes the pictures, both engines run every check.
  const screenshot = (page: Page, name: string) => browser.browserType() === chromium
    && page.screenshot({ path: join(pictures, name + '-' + label + '.png'), scale: 'css', caret: 'initial' })
  const errors: string[] = []
  const { created, page } = await context(browser, origin, options, errors)
  const dialog = page.locator('#chooser')
  const multiple = page.locator('.row').filter({ hasText: 'type-case' })

  await page.goto(origin)
  // Folded groups show only projects with news. A question never moves a row.
  await page.locator('.fold').first().waitFor()
  assert.deepEqual(await page.locator('.row').evaluateAll(rows => rows.map(row => row instanceof HTMLElement && row.dataset.state)
    .filter(state => !['needs_input', 'failed', 'unreadable', 'working', 'done'].includes(String(state)))), [])
  assert.ok(await page.locator('.row').count() < 45)
  await screenshot(page, 'folded')
  await unfold(page)
  await page.reload()
  await page.locator('.row').nth(44).waitFor()
  assert.match(await page.locator('footer').innerText(), /Not affiliated with or endorsed by T3 Tools/)
  await page.keyboard.press('/')
  await page.keyboard.type('unusually')
  assert.equal(await page.locator('.row:visible').count(), 1)
  await page.locator('#search').fill('')
  await page.locator('#search').blur()
  assert.equal(await page.locator('#groups section').count(), 6)
  assert.equal(await page.locator('.row').count(), 45)
  assert.equal(await page.locator('.vacant').count(), 1)
  assert.equal(await page.locator('.row[data-state=unreadable]').count(), 1)
  // One project that fails says so itself. The rest of the list is fine.
  assert.equal(await page.locator('.row[data-state=unreadable] .state').innerText(), 'Unreadable')
  assert.match(await page.locator('.row[data-state=unreadable] .state').getAttribute('title') ?? '', /^List from .*ago$/)
  assert.equal(await page.locator('#notice').isVisible(), false)
  assert.equal(await page.locator('.row[data-state=needs_input]').count(), 5)
  // State is never color alone: a mark and a word for news, a time for quiet projects.
  assert.equal(await page.locator('.row[data-state=working] .state').first().innerText(), 'Working')
  assert.ok(await page.locator('.row[data-state=working] .state svg').first().isVisible())
  assert.equal(await page.locator('.row[data-state=working] time').first().isVisible(), false)
  assert.equal(await page.locator('.row[data-state=quiet] .state').first().evaluate(node => node.clientWidth), 1)
  await checkLayout(page, touch)
  await screenshot(page, 'all')
  assert.equal(await page.locator('.row').first().getAttribute('href'), 't3code://threads/sample/sample-0-0')

  // Keyboard: search, fold a group, reload, filter, open the chat list.
  await page.keyboard.press('/')
  await checkFocus(page, '#search')
  await page.locator('#search').press('Tab')
  await checkFocus(page, '.fold')
  await page.keyboard.press('Tab')
  await checkFocus(page, 'a.row')
  await page.keyboard.press('Shift+Tab')
  await checkFocus(page, '.fold')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !localStorage.getItem('unfolded')?.includes('Workshop'))
  await page.reload()
  const first = page.locator('.fold').first()
  await first.waitFor()
  assert.equal(await first.getAttribute('aria-expanded'), 'false')
  const left = await page.locator('#groups section').first().locator('.row').evaluateAll(rows => rows.map(row => row instanceof HTMLElement && row.dataset.state))
  assert.ok(left.length && !left.includes('quiet'), left.join())
  await page.locator('#search').fill('nowhere')
  await page.locator('#reset').click()
  await first.click()
  await multiple.focus()
  await page.keyboard.press('Enter')
  await dialog.waitFor()
  await checkFocus(page, '.close')
  assert.equal(await dialog.locator('a').count(), 3)
  await checkLayout(page, touch)
  await screenshot(page, 'chats')
  await page.keyboard.press('Tab')
  // WebKit on macOS does not Tab to links without tabindex, so every link has one.
  await checkFocus(page, '#chooser a')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await checkFocus(page, 'button.row')
  await page.locator('.row').filter({ hasText: 'sound-archive' }).click()
  assert.equal(await dialog.locator('img, script, [href^="javascript:"]').count(), 0)
  assert.match(await dialog.innerText(), /<img src=x onerror=alert\(1\)>/)
  await dialog.locator('.close').click()

  // This test server is local, so the machine itself opens a project without a chat.
  const quiet = page.locator('.row').filter({ hasText: 'stencil' })
  if (!mobile) {
    opened.length = 0
    await quiet.click()
    await page.getByText('Opening stencil in T3 Code').waitFor()
    await page.locator('.item').filter({ hasText: 'folding-plan' }).hover()
    await page.getByRole('button', { name: 'New chat in T3 Code, folding-plan' }).click()
    await page.waitForTimeout(100)
    assert.deepEqual(opened, ['/sample/p8', '/sample/p0'])
    assert.deepEqual(errors, [])
    await page.locator('.row').filter({ hasText: 'herb-crate' }).click()
    await page.getByText('Could not open herb-crate in T3 Code.').waitFor()
    assert.equal(errors.length, 1)
    errors.length = 0
    await checkSlowOpen(page)
  } else assert.equal(await quiet.getAttribute('href'), 't3code://new/draft?environmentId=sample&projectId=t3-p8&title=stencil')
  assert.deepEqual(errors, [])
  await created.close()

  // Remote projects can only hand validated links to the viewing computer.
  const linksOnly = colorScheme === 'dark'
  const machines = await serve({ live: await machineExample(), port: 0, linksOnly, open: async () => { throw new Error('Unexpected window') } })
  try {
    const url = addressOf(machines)
    const trial = await context(browser, url, options, errors)
    await checkMachines(trial.page, url, mobile, linksOnly)
    await checkLayout(trial.page, touch)
    await screenshot(trial.page, 'machines')
    await trial.created.close()
  } finally {
    machines.close()
    machines.closeAllConnections()
  }

  const disk = diskExample(mobile)
  const mounted = await serve({ live: disk.live, port: 0, open: async () => { throw new Error('Unexpected window') } })
  try {
    const url = addressOf(mounted)
    const trial = await context(browser, url, options, errors)
    await checkDisks(trial.page, url, disk, mobile, colorScheme === 'light')
    await checkLayout(trial.page, touch)
    await trial.created.close()
  } finally {
    mounted.close()
    mounted.closeAllConnections()
    disk.remove()
  }

  // Demo and the empty state.
  const demoOrigin = addressOf(demoServer)
  const shown = await context(browser, demoOrigin, options, errors)
  await shown.page.goto(demoOrigin)
  await unfold(shown.page)
  assert.equal(await shown.page.locator('#badge').isVisible(), true)
  assert.equal(await shown.page.locator('a[href]').count(), 0)
  await checkLayout(shown.page, touch)
  await screenshot(shown.page, 'demo')
  await shown.page.locator('.row').first().click()
  const chat = shown.page.locator('#demo-chat')
  await chat.waitFor()
  assert.match(await chat.innerText(), /Online shop · Weekend discount[\s\S]*opens in T3 Code[\s\S]*items already on sale/)
  await checkLayout(shown.page, touch)
  await screenshot(shown.page, 'demo-chat')
  await shown.page.keyboard.press('Escape')
  await chat.waitFor({ state: 'hidden' })
  await shown.created.close()

  const emptyOrigin = addressOf(nothing)
  const blank = await context(browser, emptyOrigin, options, errors)
  await blank.page.goto(emptyOrigin)
  await blank.page.locator('#command').waitFor()
  assert.match(await blank.page.locator('#command').innerText(), /init/)
  await checkLayout(blank.page, touch)
  await screenshot(blank.page, 'empty')
  await blank.created.close()
  assert.deepEqual(errors, [])
  console.log(label + ': folded groups, list, search, keyboard, focus, links, unplug and reconnect, touch targets, no overflow, demo, empty, no console errors')
}

async function checkUpdates(browser: Browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5_000)
  const errors: string[] = []
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', error => errors.push(error.message))
  let calls = 0
  page.on('request', request => { if (request.url() === origin + '/api/projects') calls++ })
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 1_000))
  await page.goto(origin)
  await unfold(page)
  await page.locator('.row').filter({ hasText: 'type-case' }).click()
  await page.keyboard.press('Tab')
  await checkFocus(page, '#chooser a')
  await page.clock.fastForward(14_000)
  assert.equal(calls, 1)
  const updated = page.waitForResponse(origin + '/api/projects')
  await page.clock.fastForward(1_000)
  await updated
  await page.waitForFunction(() => document.activeElement?.matches('#chooser a'))
  await checkFocus(page, '#chooser a')
  assert.equal(calls, 2)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.fastForward(60_000)
  assert.equal(calls, 2)
  await page.evaluate(() => {
    // Simulated network failure without any external access.
    window.fetch = () => Promise.reject(new Error('offline'))
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.getByText(productName + ' not responding', { exact: false }).waitFor()
  assert.equal(await page.locator('.row').count(), 45)
  assert.ok(await page.locator('#chooser').isVisible())
  await page.evaluate(() => { window.fetch = async () => new Response(null, { status: 403 }) })
  await page.clock.fastForward(15_000)
  await page.getByText('Access denied', { exact: false }).waitFor()
  assert.equal(await page.locator('.row, .chat').count(), 0)
  assert.ok(!await page.locator('#chooser').isVisible())
  assert.deepEqual(errors, [])
  await page.close()
  console.log('15 s interval, pause in hidden tab, focus, lost connection and revoked access checked')
}

async function checkOpeningAndSetup(browser: Browser) {
  const errors: string[] = []
  const desktop = await context(browser, origin, { viewport: { width: 1440, height: 900 } }, errors)
  if (process.platform !== 'linux') {
    await desktop.page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' }))
  }
  await desktop.page.goto(origin)
  await unfold(desktop.page)
  assert.equal(await desktop.page.locator('.row').first().getAttribute('href'), 'https://app.t3.codes/threads/sample/sample-0-0')
  const empty = desktop.page.locator('.row').filter({ hasText: 'stencil' })
  assert.equal(await empty.getAttribute('href'), null)
  opened.length = 0
  await Promise.all([desktop.page.waitForResponse('**/api/open'), empty.click()])
  assert.deepEqual(opened, ['/sample/p8'])
  await desktop.created.close()

  const { created, page } = await context(browser, origin, { ...devices['iPhone 14'], viewport: { width: 390, height: 844 } }, errors)
  await page.route('**/api/projects', async route => {
    const response = await route.fetch()
    const data = await response.json()
    const local = data.groups[0].projects[8]
    local.draft = 't3code://new/draft?environmentId=sample&projectId=blue&other=value'
    const machines = ['approval', 'missing', 'unreachable'].map(problem => ({
      ...local, name: problem, id: problem, state: null, draft: null, machine: 'Studio',
      t3: { status: 'unavailable', asOf: null, problem },
    }))
    data.groups = [{ name: 'Paper', projects: [local, ...machines] }]
    await route.fulfill({ response, json: data })
  })
  await page.goto(origin)
  await unfold(page)
  const rows = page.locator('.row')
  assert.equal(await rows.first().getAttribute('href'), 't3code://new')
  assert.doesNotMatch(await rows.nth(3).innerText(), /offline|not connected/i)
  for (const [index, pattern] of [[1, /read-only/], [2, /SSH.*t3.*PATH/], [3, /T3 Code not responding/]] as const) {
    await rows.nth(index).tap()
    assert.match(await page.locator('#chooser').innerText(), pattern)
    assert.equal(await page.locator('#chooser a, #chooser .choice').count(), 0)
    await page.keyboard.press('Escape')
    await page.locator('#chooser').waitFor({ state: 'hidden' })
  }
  for (const code of Object.keys(languages)) {
    // Taps in the same place would count as double taps at this speed.
    await page.locator('#settings-button').press('Enter')
    await page.locator('#language').selectOption(code)
    await page.waitForFunction(code => document.documentElement.lang === code, code)
    await page.locator('#back').press('Enter')
    const notice = await page.locator('#notice').textContent()
    assert.ok(notice?.includes(commandName + ' --port 0') && notice.includes('SSH') && notice.includes('PATH'), code)
    await checkLayout(page, 44)
  }
  assert.deepEqual(errors, [])
  await created.close()
  console.log('Linux empty project, phone draft validation, SSH PATH and linked sign-in notices in 14 languages checked')
}

const browser = await (useWebKit ? webkit : chromium).launch()
try {
  await checkFrontend(browser, addressOf(nothing))
  await checkOpeningAndSetup(browser)
  await checkUpdates(browser)
  const errors: string[] = []
  const target = addressOf(demoServer)
  const narrow = await context(browser, target, { viewport: { width: 320, height: 720 } }, errors)
  await checkNavigation(narrow.page, target)
  await narrow.created.close()
  const silence = await context(browser, target, { viewport: { width: 390, height: 844 }, locale: 'en-GB' }, errors)
  await checkSilence(silence.page, target)
  await silence.created.close()
  const preferences = await context(browser, target, { viewport: { width: 390, height: 844 } }, errors)
  await checkThemes(preferences.page, target)
  await preferences.created.close()
  const localized = await context(browser, target, { ...devices['iPhone 14'], locale: 'de-AT' }, errors)
  await checkLanguages(localized.page, target)
  await localized.created.close()
  for (const mobile of [true, false]) {
    const trial = await context(browser, target, mobile
      ? { ...devices['iPhone 14'], locale: 'ar-EG' }
      : { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 }, locale: 'ja-JP', colorScheme: 'dark' }, errors)
    await checkDialogs(trial.page, target, mobile)
    await trial.created.close()
  }
  console.log('Long and empty labels, double clicks, Back, refresh, reload and missing T3 checked')
  for (const mobile of [true, false]) {
    const state = demo()
    const editing = await serve({ live: () => state, port: 0, demo: true })
    try {
      const url = addressOf(editing)
      const trial = await context(browser, url, mobile
        ? { ...devices['iPhone 14'], locale: 'ar-EG', viewport: { width: 390, height: 844 } }
        : { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 }, locale: 'de-DE', colorScheme: 'dark' }, errors)
      if (mobile) await editByTouch(trial.page, url)
      else await editByKeyboard(trial.page, url)
      await trial.created.close()
    } finally {
      editing.close()
      editing.closeAllConnections()
    }
  }
  console.log('Touch and keyboard edits, move, hide, restore, reset, Back, refresh and reload checked')
  assert.deepEqual(errors, [])
  for (const width of [390, 1440]) {
    for (const theme of ['light', 'dark'] as const) await inspect(browser, width, theme)
  }
} finally {
  await browser.close()
  for (const running of [server, demoServer, nothing]) {
    running.close()
    running.closeAllConnections()
  }
}
