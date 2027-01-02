import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import type { Snapshot } from '../src/live.ts'
import { unfold } from './unfold.ts'

export async function checkNavigation(page: Page, origin: string) {
  const long = 'ورق ' + 'Folded paper '.repeat(8)
  await page.route(origin + '/api/projects', async route => {
    const response = await route.fetch()
    const data: Snapshot = await response.json()
    const first = data.groups[0]!
    first.name = 'Paper '.repeat(18).trim()
    // A working project comes first, then a question in a project with a long name.
    first.projects.unshift(first.projects.splice(1, 1)[0]!)
    first.projects[1]!.name = long
    if (silent) first.projects[1]!.state = 'quiet'
    for (let i = 5; i <= 9; i++) data.groups.push({ name: 'Shelf ' + i, projects: [] })
    await route.fulfill({ response, json: data })
  })
  let silent = false
  const press = (key: string) => page.keyboard.press(key)
  const active = () => page.locator(':focus').getAttribute('data-key')
  const focused = () => page.locator('.row:focus .name').textContent()
  const first = page.locator('.fold').first()
  const question = page.locator('.row[data-state=needs_input]')
  await page.goto(origin)
  await question.waitFor()
  assert.equal(await question.locator('.name').getAttribute('title'), long)
  assert.ok(await question.evaluate(node => {
    const name = node.querySelector('bdi')!
    return name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis'
      && document.documentElement.scrollWidth <= 320
  }))
  assert.equal(await first.locator('.amount').innerText(), '4')
  assert.match(await first.ariaSnapshot(), /4 projects/)
  assert.ok(await first.evaluate(node => node.scrollWidth <= node.clientWidth))
  await press('ArrowDown')
  assert.equal(await active(), await first.getAttribute('data-key'))
  await press('9')
  assert.equal(await active(), 'group-Shelf 9')
  await press('ArrowUp')
  assert.equal(await active(), 'group-Shelf 8')
  // A folded group shows the working project and hides the quiet ones.
  await press('2')
  assert.equal(await active(), 'group-Community')
  await press('ArrowDown')
  assert.equal(await focused(), 'Summer fair')
  await press('ArrowDown')
  assert.equal(await active(), 'group-Home')
  await press('2')
  await press('Enter')
  assert.equal(await active(), 'group-Community')
  await press('ArrowDown')
  await press('ArrowDown')
  assert.equal(await focused(), 'Food drive')
  await press('Enter')
  await page.locator('#demo-chat').waitFor()
  await press('1')
  await press('ArrowUp')
  assert.ok(await page.locator('#demo-chat .close:focus').isVisible())
  await press('Escape')
  await page.locator('#demo-chat').waitFor({ state: 'hidden' })
  await press('ArrowUp')
  assert.equal(await focused(), 'Summer fair')
  await press('ArrowUp')
  await press('Enter')
  await press('ArrowDown')
  await press('ArrowDown')
  assert.equal(await active(), 'group-Home')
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
  // A search opens every group with a match. Folding one then is not saved.
  await page.locator('#search').fill('Food drive')
  await press('Tab')
  await press('1')
  assert.equal(await active(), 'group-Community')
  await press('ArrowDown')
  assert.equal(await focused(), 'Food drive')
  await press('ArrowUp')
  await press('Enter')
  assert.equal(await page.locator('.row').count(), 0)
  await press('Enter')
  assert.equal(await page.locator('.row').count(), 1)
  assert.equal(await page.evaluate(() => localStorage.getItem('unfolded')), '[]')
  await page.locator('#search').fill('')
  assert.equal(await page.locator('#groups section').count(), 9)
  await question.click()
  await page.locator('#demo-chat').waitFor()
  await press('Escape')
  await page.locator('#demo-chat').waitFor({ state: 'hidden' })
  assert.ok(await question.evaluate(node => node === document.activeElement))
  // The answered project leaves the folded group, and the group takes the focus.
  silent = true
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await question.waitFor({ state: 'detached' })
  assert.equal(await active(), await first.getAttribute('data-key'))
  console.log('Folded groups, long names at 320 px, arrow keys, group shortcuts and native Enter checked')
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
  await unfold(page)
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
  await page.locator('#notice').waitFor()
  await fits()
  assert.match(await page.locator('#notice').textContent() ?? '', /t3.*PATH/)
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.locator('#settings-button').dblclick()
  await page.locator('#settings').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('#settings').waitFor({ state: 'hidden' })
}

/** One failed read belongs to its project. If most fail, one line names T3 Code and offers another try. */
export async function checkSilence(page: Page, origin: string) {
  let failing = 1
  await page.route('**/api/projects', async route => {
    const response = await route.fetch()
    const data = await response.json()
    const projects = data.groups.flatMap((group: { projects: object[] }) => group.projects)
    const asOf = new Date(Date.now() - 4 * 60_000).toISOString()
    for (const project of projects.slice(0, failing)) project.t3 = { status: 'stale', asOf, problem: 'unreachable' }
    await route.fulfill({ response, json: data })
  })
  await page.goto(origin)
  const unreadable = page.locator('.row[data-state=unreadable]')
  await unreadable.waitFor()
  assert.equal(await unreadable.count(), 1)
  assert.equal(await page.locator('#notice').isVisible(), false)
  failing = Infinity
  await page.reload()
  const retry = page.locator('#retry')
  await retry.waitFor()
  assert.equal(await page.locator('#notice-title').innerText(), 'T3 not responding')
  assert.equal(await page.locator('#notice-text').innerText(), 'List from 4 min ago')
  // The last known states stay, so the list does not turn red as a whole.
  assert.equal(await unreadable.count(), 0)
  await retry.click()
  assert.ok(await retry.isDisabled())
  assert.match(await page.locator('#notice-text').innerText(), /^Asking T3 Code/)
  failing = 0
  await page.locator('#notice').waitFor({ state: 'hidden' })
  await page.unroute('**/api/projects')
  console.log('One unreadable project, a silent T3 Code and another try checked')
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
