import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { catalog } from '../src/config.ts'
import { folderAvailable } from '../src/disk.ts'
import { fixed } from '../src/live.ts'
import { createOverview } from '../src/overview.ts'
import { parseThreads } from '../src/threads.ts'

export function diskExample(single: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'disks-'))
  const routes = [['Gold', 'Discounts'], ['Gold', 'Returns']]
  if (!single) routes.push(['Blue', 'Catalog'], ['Green', 'Delivery'])
  const projects = routes.map(([drive, name]) => {
    const path = join(root, drive!, name!)
    mkdirSync(path, { recursive: true })
    return { name: name!, path }
  })
  let now = Date.now()
  const settings = { groups: [{ name: 'Business', projects }] }
  const overview = createOverview(catalog(settings), {
    available: folderAvailable,
    async readThreads(path) {
      return parseThreads(path.startsWith(join(root, 'Gold')) ? [{
        threadId: 'sale', title: 'Weekend sale', status: 'idle', projectId: 'offers',
        updatedAt: new Date(now - 300_000).toISOString(), settled: false, snoozed: false,
        link: 'https://app.t3.codes/threads/store/sale', waitingForInput: true,
      }] : [])
    },
    async readSession() { return [] },
  }, () => now)
  const disk = join(root, 'Gold')
  async function poll() {
    now += 16_000
    await overview.refresh()
  }
  return {
    live: fixed(settings, overview),
    poll,
    unplug: () => renameSync(disk, disk + ' out'),
    reconnect: () => renameSync(disk + ' out', disk),
    remove: () => rmSync(root, { force: true, recursive: true }),
  }
}

export async function checkDisks(page: Page, url: string, disk: ReturnType<typeof diskExample>, mobile: boolean, betweenPolls: boolean) {
  const opens: string[] = []
  page.on('request', request => { if (request.url().endsWith('/api/open')) opens.push(request.url()) })
  await page.goto(url)
  const waiting = page.locator('.lane').first()
  await waiting.locator('.lane-row').first().waitFor()
  assert.match(await waiting.locator('h2').innerText(), /needs you 2/i)
  assert.equal(await waiting.locator('.detail').textContent(), 'Discounts +1')
  assert.match(await waiting.locator('.lane-row').ariaSnapshot(), /2 waiting/)
  await page.locator('#view-all').click()
  assert.equal(await page.locator('#needed').textContent(), '2 need you')
  const row = page.locator('.row').filter({ hasText: 'Discounts' })
  const chooser = page.locator('#chooser')
  assert.equal(await row.getAttribute('href'), 't3code://threads/store/sale')
  disk.unplug()
  if (mobile) await row.tap()
  else { await row.focus(); await page.keyboard.press('Enter') }
  await chooser.waitFor()
  await chooser.getByText('Weekend sale').waitFor()
  assert.match(await chooser.innerText(), /Reconnect the drive or computer/)
  assert.equal(await chooser.locator('.choice, a').count(), 0)
  await page.goBack()
  await chooser.waitFor({ state: 'hidden' })
  await disk.poll()
  await page.reload()
  await row.getByText('Not connected').waitFor()
  assert.equal(await row.getAttribute('href'), null)
  assert.equal(await page.locator('.row').count(), mobile ? 2 : 4)
  assert.equal(await page.locator('#needed').textContent(), 'Status unknown')
  assert.equal(await page.locator('.quick').count(), 0)
  await page.locator('#view-waiting').click()
  await page.locator('.lane h2').filter({ hasText: 'Not connected 2' }).waitFor()
  assert.equal(await page.locator('.lane-row .detail').textContent(), 'Discounts +1')
  assert.match(await waiting.innerText(), /Status unknown/i)
  assert.doesNotMatch(await waiting.innerText(), /all answered/i)
  if (mobile) await page.locator('.lane-row').tap()
  const check = () => page.waitForResponse('**/api/connected/*')
  await Promise.all([check(), row.click()])
  await chooser.getByText('Weekend sale').waitFor()
  assert.equal(await chooser.locator('.choice, a').count(), 0)
  if (betweenPolls) {
    await page.keyboard.press('Escape')
    await chooser.waitFor({ state: 'hidden' })
    disk.reconnect()
    await Promise.all([check(), mobile ? row.tap() : row.press('Enter')])
  } else {
    disk.reconnect()
    await disk.poll()
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  }
  await chooser.locator('a.chat').waitFor()
  assert.equal(await chooser.locator('a.chat').getAttribute('href'), 't3code://threads/store/sale')
  await page.keyboard.press('Escape')
  await chooser.waitFor({ state: 'hidden' })
  assert.equal(await row.getAttribute('href'), 't3code://threads/store/sale')
  assert.deepEqual(opens, [])
}
