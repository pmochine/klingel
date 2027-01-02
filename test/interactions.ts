import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import type { Snapshot } from '../src/live.ts'

export async function checkNavigation(page: Page, origin: string) {
  const long = 'ورق ' + 'Folded paper '.repeat(8)
  await page.route(origin + '/api/projects', async route => {
    const response = await route.fetch()
    const data: Snapshot = await response.json()
    const first = data.groups[0]!
    first.name = 'Paper '.repeat(18).trim()
    // A working project comes first. Two projects are waiting.
    first.projects.unshift(first.projects.splice(1, 1)[0]!)
    first.projects[1]!.name = long
    if (!answered) first.projects[2]!.state = 'needs_input'
    if (silent) first.projects[1]!.state = 'working'
    for (let i = 5; i <= 9; i++) data.groups.push({ name: 'Shelf ' + i, projects: [] })
    await route.fulfill({ response, json: data })
  })
  let answered = false
  let silent = false
  const press = (key: string) => page.keyboard.press(key)
  const active = () => page.locator(':focus').getAttribute('data-key')
  const first = page.locator('summary').first()
  const caller = page.locator('.caller')
  await page.goto(origin)
  await caller.waitFor()
  assert.equal(await caller.locator('.name').getAttribute('title'), long)
  assert.equal(await page.locator('.more').textContent(), '+1')
  assert.ok(await caller.evaluate(node => {
    const name = node.querySelector('bdi')!
    return name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis'
      && document.documentElement.scrollWidth <= 320
  }))
  // The red number stays visible while the group is open.
  assert.equal(await first.locator('.amount').innerText(), '4')
  assert.equal(await first.locator('.ring').innerText(), '2')
  assert.match(await first.ariaSnapshot(), /4 projects.*2 need you/s)
  assert.ok(await first.evaluate(node => node.scrollWidth <= node.clientWidth))
  await press('ArrowDown')
  assert.equal(await active(), await first.getAttribute('data-key'))
  await press('9')
  assert.equal(await active(), 'group-Shelf 9')
  await press('ArrowUp')
  assert.equal(await active(), 'group-Shelf 8')
  await press('2')
  assert.equal(await active(), 'group-Community')
  await press('ArrowDown')
  assert.equal(await page.locator('.row:focus .name').textContent(), 'Summer fair')
  await press('ArrowDown')
  assert.equal(await page.locator('.row:focus .name').textContent(), 'Food drive')
  await press('Enter')
  await page.locator('#demo-chat').waitFor()
  await press('1')
  await press('ArrowUp')
  assert.ok(await page.locator('#demo-chat .close:focus').isVisible())
  await press('Escape')
  await page.locator('#demo-chat').waitFor({ state: 'hidden' })
  await press('ArrowUp')
  assert.equal(await page.locator('.row:focus .name').textContent(), 'Summer fair')
  await press('ArrowUp')
  await press('Enter')
  await press('ArrowDown')
  assert.equal(await active(), 'group-Home')
  assert.ok(await first.locator('.ring').isVisible())
  for (const modifier of ['altKey', 'metaKey', 'ctrlKey']) {
    for (const key of ['1', 'ArrowDown']) {
      await page.locator(':focus').dispatchEvent('keydown', { key, [modifier]: true })
      assert.equal(await active(), 'group-Home')
    }
  }
  await press('/')
  await press('1')
  await press('ArrowDown')
  await press('Enter')
  assert.equal(await page.locator('#search:focus').inputValue(), '1')
  await page.locator('#search').fill('Summer fair')
  await press('Tab')
  await press('1')
  assert.equal(await active(), 'group-Community')
  await press('ArrowDown')
  assert.equal(await page.locator('.row:focus .name').textContent(), 'Summer fair')

  // Only the two callers, then every project again once one of them has its answer.
  await page.locator('.more').click()
  assert.equal(await page.locator('#search').inputValue(), '')
  assert.equal(await page.locator('.row:visible').count(), 2)
  answered = true
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.locator('.more').waitFor({ state: 'detached' })
  assert.equal(await page.locator('details').count(), 9)
  await page.locator('#settings-button').hover()
  await page.mouse.wheel(0, 400)
  await page.waitForFunction(() => scrollY > 50)
  await caller.click()
  await page.locator('#demo-chat').waitFor()
  await press('Escape')
  await page.locator('#demo-chat').waitFor({ state: 'hidden' })
  assert.ok(await caller.evaluate(node => node === document.activeElement))
  silent = true
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await caller.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.row:focus .name').textContent(), long)
  console.log('Group counts, long names at 320 px, arrow keys, group shortcuts and native Enter checked')
}

/** Change only the invented response. The demo server cannot open anything. */
export async function checkDialogs(page: Page, origin: string, mobile: boolean) {
  const name = 'اسم ' + 'Shop'.repeat(240)
  const title = '書き出し ' + 'Catalog'.repeat(300)
  let missing = false
  await page.route(origin + '/api/projects', async route => {
    const response = await route.fetch()
    const data: Snapshot = await response.json()
    const first = data.groups[0]!
    first.name = 'Business ' + 'ABC'.repeat(320)
    // Put the two-chat project first for the nested dialog checks.
    first.projects.unshift(first.projects.splice(1, 1)[0]!)
    first.projects[0]!.name = name
    first.projects[0]!.threads[0]!.title = '   '
    first.projects[0]!.threads[1]!.title = title
    first.projects[1]!.name = ''
    if (missing) for (const project of data.groups.flatMap(group => group.projects)) {
      project.state = null
      project.t3 = { status: 'unavailable', problem: 'missing', asOf: null }
      project.threads = []
      project.updatedAt = null
    }
    await route.fulfill({ response, json: data })
  })
  const row = page.locator('.row').first()
  const chooser = page.locator('#chooser')
  const demo = page.locator('#demo-chat')
  const untitled = mobile ? 'بلا عنوان' : '無題'
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
  await page.goto(origin)
  await row.waitFor()
  await fits()
  assert.equal(await row.locator('.name bdi').textContent(), name)
  assert.equal(await row.locator('.name bdi').evaluate(node => getComputedStyle(node).direction), 'rtl')
  assert.equal(await page.locator('.row .name').nth(1).textContent(), untitled)
  await row.dblclick()
  await chooser.waitFor()
  assert.equal(await chooser.locator('.title').first().textContent(), untitled)
  assert.equal(await chooser.locator('.title bdi').last().textContent(), title)
  assert.equal(await chooser.evaluate(node => node.scrollWidth - node.clientWidth), 0)
  await chooser.locator('.chat').last().click()
  await demo.waitFor()
  assert.equal(await demo.locator('h2 bdi').last().textContent(), title)
  assert.deepEqual(await page.evaluate(() => history.state), { dialogs: 2 })
  await page.goBack()
  await demo.waitFor({ state: 'hidden' })
  assert.ok(await chooser.isVisible())
  await page.goBack()
  await chooser.waitFor({ state: 'hidden' })
  assert.equal(page.url(), origin + '/')

  // Only the keyboard opens this chat. A refresh replaces its opener before Escape.
  const next = page.locator('.row').nth(1)
  await page.keyboard.press('/')
  await page.keyboard.type('Business')
  await page.keyboard.press('Tab') // Group
  await page.keyboard.press('Tab') // First project
  if (!mobile) await page.keyboard.press('Tab') // New chat
  await page.keyboard.press('Tab')
  assert.ok(await next.evaluate(node => document.activeElement === node))
  await page.keyboard.press('Enter')
  await demo.waitFor()
  await next.evaluate(node => {
    node.id = 'before-refresh'
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.locator('#before-refresh').waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await demo.waitFor({ state: 'hidden' })
  assert.ok(await next.evaluate(node => document.activeElement === node))
  await fits()
  await row.click()
  await chooser.waitFor()
  missing = true
  await page.reload()
  await page.locator('.warning').first().waitFor()
  await fits()
  assert.match(await page.locator('#notice').textContent() ?? '', /t3.*PATH/)
  assert.equal(await page.locator('#ringing').isVisible(), false)
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.locator('#settings-button').dblclick()
  await page.locator('#settings').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('#settings').waitFor({ state: 'hidden' })
}

/** A slow response to one project must leave a newer dialog open. */
export async function checkSlowOpen(page: Page) {
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  let calls = 0
  await page.route('**/api/open', async route => {
    calls++
    await pending
    await route.fulfill({ status: 200, body: 'Opened' })
  })
  const received = page.waitForResponse('**/api/open')
  const project = page.locator('.row').filter({ hasText: 'stencil' })
  await project.dblclick()
  await project.press('Enter')
  await page.locator('.row').filter({ hasText: 'type-case' }).click()
  await page.locator('#chooser').waitFor()
  finish()
  await received
  await page.unroute('**/api/open')
  assert.equal(calls, 1)
  assert.ok(await page.locator('#chooser').isVisible())
}
