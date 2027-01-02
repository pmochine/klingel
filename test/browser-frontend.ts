import assert from 'node:assert/strict'
import type { Browser } from 'playwright'
import { wrapFrontend } from '../src/frontend.ts'
import { serve } from '../src/server.ts'
import { machineExample } from './browser-machines.ts'
import { unfold } from './unfold.ts'

// T3 Code resolves every theme into these variables. Invented colors.
const themes = `[data-app-sidebar] { --sidebar: rgb(250 240 230); --popover: #fff; --contrast-sidebar-foreground: #221a14;
    --contrast-sidebar-muted-foreground: color-mix(in srgb, #221a14 70%, rgb(250 240 230)); --contrast-sidebar-row-hover: #f0dfd0;
    --contrast-sidebar-row-selected: rgb(34 26 20 / 8%); --sidebar-control-surface: #f4e6d8; --ring: #a04a10 }
  html[data-theme-id=night] [data-app-sidebar] { --sidebar: var(--app-theme-sidebar); --contrast-sidebar-foreground: #eee }`

export async function checkFrontend(browser: Browser, parentOrigin: string) {
  const live = await machineExample()
  live().settings.t3Frontend = true
  const opened: string[] = []
  const server = await serve({ live, port: 0, linksOnly: false, open: async path => { opened.push(path) } })
  const context = await browser.newContext({ viewport: { width: 1300, height: 800 }, locale: 'en' })
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const origin = 'http://127.0.0.1:' + address.port
    const html = wrapFrontend(`<!doctype html><html><style>body{width:100%;height:100vh;margin:0}
      svg{vertical-align:middle;display:block}
      ${themes}</style><body>
      <div id="root"></div><input id="typing" style="position:fixed;z-index:1;right:0;bottom:0"><button style="position:fixed;inset:0">Workspace</button></body></html>`, address.port)
    const page = await context.newPage()
    page.setDefaultTimeout(7500)
    const writes: string[] = []
    let offline = false
    await page.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() !== 'GET') writes.push(url.pathname)
      if (url.origin === parentOrigin) return route.fulfill({ contentType: 'text/html', body: html })
      if (url.origin !== origin || offline) return route.abort()
      if (!['/', '/app.js', '/theme.js'].includes(url.pathname)) return route.continue()
      // Browsers lack Electron's registered scheme. Substitute only the test parent.
      const response = await route.fetch()
      const headers = response.headers()
      headers['content-security-policy'] = headers['content-security-policy']!.replace('t3code://app', parentOrigin)
      return route.fulfill({ response, headers, body: (await response.text()).replace('t3code://app', parentOrigin) })
    })
    await page.goto(parentOrigin)
    const frame = page.frameLocator('#project-list')
    const toggle = page.locator('#project-panel .toggle')
    const workspace = page.getByText('Workspace', { exact: true })
    await unfold(frame)
    assert.equal((await page.locator('#project-list').boundingBox())?.y, 52)
    assert.equal((await workspace.boundingBox())?.x, 300)
    assert.equal((await workspace.boundingBox())?.width, 1000)
    const rows = frame.locator('.row')
    assert.equal(await frame.locator('footer').isVisible(), false)
    // T3 Code's own styles center pictures in a line. The K must still share the baseline.
    const drop = await page.locator('#project-panel strong').evaluate(name => {
      const line = document.createElement('i')
      line.style.cssText = 'display:inline-block;width:1px;height:0'
      name.append(line)
      const gap = name.querySelector('svg')!.getBoundingClientRect().bottom - line.getBoundingClientRect().bottom
      line.remove()
      return gap
    })
    assert.ok(Math.abs(drop) < 0.6, 'K is off the baseline by ' + drop)
    const logo = (await page.locator('#project-panel .logo').boundingBox())!
    await rows.first().click()
    await page.waitForURL(parentOrigin + '/#/here/red')
    // The sidebar wears the theme of T3 Code and follows a change at once. It also marks the chat on screen.
    const list = frame.locator('html')
    const wears = (paper: string, scheme: string) => list.evaluate((node, [paper, scheme]) => new Promise<void>((resolve, reject) => {
      const started = Date.now()
      const look = () => {
        if (getComputedStyle(node).backgroundColor === paper && node.dataset.scheme === scheme) resolve()
        else if (Date.now() - started > 3000) reject(new Error(getComputedStyle(node).backgroundColor + ' ' + node.dataset.scheme))
        else setTimeout(look, 20)
      }
      look()
    }), [paper, scheme])
    await wears('rgb(250, 240, 230)', 'light')
    assert.equal(await page.locator('#project-panel').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(250, 240, 230)')
    await page.evaluate(() => {
      const root = document.documentElement
      root.classList.add('dark')
      root.dataset.themeId = 'night'
      root.style.setProperty('--app-theme-sidebar', 'rgb(40, 20, 10)')
    })
    await wears('rgb(40, 20, 10)', 'dark')
    await page.evaluate(() => { document.documentElement.style.setProperty('--app-theme-sidebar', 'rgb(10, 20, 40)') })
    await wears('rgb(10, 20, 40)', 'dark')
    assert.ok(await frame.locator('.row:not([aria-current])').count())
    assert.equal(await rows.first().getAttribute('aria-current'), 'true')
    await frame.locator('#settings-button').click()
    assert.equal(await frame.locator('#language').isVisible(), true)
    assert.equal(await frame.locator('#mode').isVisible() || await frame.locator('#palette').isVisible(), false)
    await page.keyboard.press('Escape')
    await frame.locator('#settings').waitFor({ state: 'hidden' })
    // Only T3 Code may set colors, and only colors.
    await list.evaluate(node => {
      const send = (colors: unknown, source: Window | null, origin = 'http://other.test') =>
        dispatchEvent(new MessageEvent('message', { source, origin, data: { type: 'theme', scheme: 'light', colors } }))
      send({ paper: 'rgb(1, 2, 3)' }, parent)
      send({ paper: 'rgb(1, 2, 3)' }, window, 'null')
      if (node.dataset.scheme !== 'dark') throw new Error('A stranger changed the theme')
    })
    await page.evaluate(origin => {
      document.querySelector('iframe')!.contentWindow!.postMessage(
        { type: 'theme', scheme: 'dark', colors: { paper: 'url(http://other.test/x)', ink: 'red;}', muted: 7 } }, origin)
    }, origin)
    await wears('rgb(0, 0, 0)', 'dark')
    assert.equal(await list.evaluate(node => node.style.length), 0)
    // Typing in T3 Code goes on while the list redraws itself.
    const typing = page.locator('#typing')
    await typing.click()
    await frame.locator('.row').first().evaluate(async node => {
      document.dispatchEvent(new Event('visibilitychange'))
      while (node.isConnected) await new Promise(resolve => setTimeout(resolve, 20))
    })
    await page.keyboard.type('Hello')
    assert.equal(await typing.inputValue(), 'Hello')
    await rows.filter({ hasText: 'Gifts' }).click()
    await frame.locator('a.chat').last().click()
    await page.waitForURL(parentOrigin + '/#/white/gold')
    await frame.locator('#chooser').waitFor({ state: 'hidden' })
    await rows.filter({ hasText: 'Posters' }).click()
    await page.getByText('Start a new chat', { exact: false }).waitFor()
    // A local project opens through the server, which asks T3 Code for the folder.
    const plus = frame.locator('.item').first().locator('.quick')
    await rows.first().hover()
    await Promise.all([page.waitForResponse('**/api/open'), plus.click()])
    assert.deepEqual(opened, ['/sample/catalog'])
    assert.deepEqual(writes.splice(0), ['/api/open'])
    const rejected = await page.evaluate(origin => {
      const frame = document.querySelector('iframe')!.contentWindow
      const valid = { type: 'thread', environment: 'ink', id: 'one' }
      const send = (data: unknown, from = origin, source: Window | null = frame) =>
        dispatchEvent(new MessageEvent('message', { source, origin: from, data }))
      send(valid, origin + '0')
      send(valid, origin, window)
      for (const data of [null, [], { ...valid, type: 'url' }, { ...valid, prompt: 'x' },
        { ...valid, environment: 'settings' }, { ...valid, environment: 'x/y' },
        ...['', 1, '..', 'a/../b', 'x?prompt=x', 'x#y', 'x\\y', 'x'.repeat(513)].map(id => ({ ...valid, id }))]) send(data)
      const before = location.hash
      send({ ...valid, environment: 'ink:1', id: 'a/b%3A1' })
      return [before, location.hash]
    }, origin)
    assert.deepEqual(rejected, ['#/white/gold', '#/ink%3A1/a%2Fb%253A1'])
    await toggle.click()
    await page.reload()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    assert.equal((await workspace.boundingBox())?.width, 1300)
    const button = (await toggle.boundingBox())!
    assert.ok(button.x >= 80 && button.x + button.width <= 120 && button.y + button.height <= 52)
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--desktop-window-controls-inset')), '120px')
    // The mark stays in place when the sidebar folds.
    const mark = (await toggle.locator('.mark').boundingBox())!
    assert.ok(Math.abs(mark.x - logo.x) <= 1 && Math.abs(mark.y - logo.y) <= 1 && mark.height === logo.height)
    const badge = toggle.locator('b')
    await badge.waitFor()
    const waiting = live().overview.snapshot().groups.flatMap(group => group.projects).filter(p => p.state === 'needs_input' || p.state === 'failed').length
    assert.ok(waiting > 0)
    assert.equal(await badge.innerText(), String(waiting))
    assert.match((await toggle.getAttribute('aria-label'))!, new RegExp(waiting + ' waiting'))
    await page.evaluate(origin => {
      const source = document.querySelector('iframe')!.contentWindow
      for (const data of [{ type: 'waiting', count: -1 }, { type: 'waiting', count: '<b>' }, { type: 'waiting', count: 7, x: 1 }]) {
        dispatchEvent(new MessageEvent('message', { source, origin, data }))
      }
    }, origin)
    assert.equal(await badge.innerText(), String(waiting))
    await page.evaluate(() => document.getElementById('root')!.setAttribute('data-window-fullscreen', ''))
    assert.ok((await toggle.boundingBox())!.x < 46)
    await page.evaluate(() => document.getElementById('root')!.removeAttribute('data-window-fullscreen'))
    await page.keyboard.press('Alt+Meta+KeyK')
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    await frame.locator('#search').click()
    await page.keyboard.press('Alt+Meta+KeyK')
    await page.locator('.toggle[aria-expanded=false]').waitFor()
    await toggle.click()
    // The bell and its name fold the list, too. The same spot opens it again.
    const bell = (await page.locator('#project-panel .logo').boundingBox())!
    const spot = [bell.x + bell.width / 2, bell.y + bell.height / 2] as const
    await page.mouse.click(...spot)
    await page.locator('.toggle[aria-expanded=false]').waitFor()
    await page.mouse.click(...spot)
    await page.locator('.toggle[aria-expanded=true]').waitFor()
    offline = true
    await page.reload()
    await workspace.click()
    const retry = page.getByText('Retry', { exact: true })
    await retry.waitFor()
    offline = false
    await retry.click()
    await frame.locator('.row').first().waitFor()
    assert.deepEqual(writes, [])
    console.log('Sidebar, live themes, fixed dialogs, chat navigation, rejected messages, collapse and offline recovery checked')
  } finally {
    await context.close()
    live().overview.stop()
    server.close()
    server.closeAllConnections()
  }
}
