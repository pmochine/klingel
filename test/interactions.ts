import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import type { Snapshot } from '../src/live.ts'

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
      project.herdr = null
      project.threads = []
      project.updatedAt = null
    }
    await route.fulfill({ response, json: data })
  })
  const lane = page.locator('.lane-row').first()
  const row = page.locator('.row').first()
  const chooser = page.locator('#chooser')
  const demo = page.locator('#demo-chat')
  const untitled = mobile ? 'بلا عنوان' : '無題'
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
  await page.goto(origin)
  await lane.waitFor()
  if (mobile) await lane.click()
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
  await page.locator('#view-all').click()
  await fits()
  await row.click()
  await chooser.waitFor()
  missing = true
  await page.reload()
  await page.locator('.warning').first().waitFor()
  await fits()
  assert.match(await page.locator('#notice').textContent() ?? '', /t3.*PATH/)
  assert.ok(await page.locator('#attention').isDisabled())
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
