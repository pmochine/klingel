import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { languages } from '../public/languages.js'
import { catalog, type Settings } from '../src/config.ts'
import type { Live } from '../src/live.ts'
import { createOverview } from '../src/overview.ts'
import { createRemotes } from '../src/remotes.ts'
import { parseThreads } from '../src/threads.ts'

export async function machineExample() {
  const settings: Settings = {
    machines: [
      { name: 'North', host: 'white' }, { name: 'South', host: 'blue' },
      { name: 'The other computer '.repeat(5).trim(), host: 'gray' },
    ],
    groups: [{ name: 'Shop', projects: [
      { name: 'Catalog', path: '/sample/catalog' },
      { name: 'Catalog', path: '/sample/catalog', machine: 'North' },
      { name: 'Catalog', path: '/sample/catalog', machine: 'South' },
      { name: 'Posters', path: '/sample/posters', machine: 'North', t3: 'p:2' },
      { name: 'Blank', path: '/sample/blank', machine: 'South' },
      { name: 'Gifts', path: '/sample/gifts', machine: 'North' },
      { name: 'A very long project name '.repeat(4), path: '/sample/long', machine: 'The other computer '.repeat(5).trim() },
    ] }],
  }
  let now = Date.now()
  let outage = false
  function list(path: string, env: string) {
    const ids = path.endsWith('gifts') ? ['red', 'gold'] : path.endsWith('catalog') ? ['red'] : []
    return parseThreads(ids.map(id => ({
      threadId: id, projectId: 'project', title: 'Choose a color',
      status: 'idle', settled: false, snoozed: false, waitingForInput: true,
      link: 'https://app.t3.codes/threads/' + env + '/' + id, updatedAt: new Date(now - 300_000).toISOString(),
    })))
  }
  const sources = { readThreads: async (path: string) => list(path, 'here') }
  const remote = createRemotes(async (host, paths) => {
    if (host === 'gray' || (outage && host === 'blue')) throw new Error('offline')
    return new Map(paths.map(path => [path, list(path, host)]))
  }, () => now)
  const overview = (settings: Settings) => createOverview(catalog(settings), sources, () => now, remote)
  const state: Live = {
    settings, overview: overview(settings), configError: false,
    editor: { memory: false, save(draft) { state.settings = draft; state.overview = overview(draft) } },
  }
  await state.overview.refresh()
  now += 16_000
  outage = true
  await state.overview.refresh()
  return () => state
}

export async function checkMachines(page: Page, origin: string, mobile: boolean, linksOnly: boolean) {
  const opens: string[] = []
  page.on('request', request => { if (request.url().endsWith('/api/open')) opens.push(request.url()) })
  await page.goto(origin)
  const rows = page.locator('.row')
  const shop = rows.filter({ hasText: 'Catalog' })
  await shop.first().waitFor()
  assert.equal(await shop.count(), 3)
  assert.deepEqual(await shop.locator('.machine bdi').allTextContents(), ['Local', 'North', 'South'])
  assert.deepEqual(await shop.evaluateAll(rows => rows.map(row => row.getAttribute('href'))), [
    't3code://threads/here/red', 't3code://threads/white/red', null,
  ])
  assert.match(await shop.last().innerText(), /out of date/)
  assert.match(await rows.last().innerText(), /Not connected/)
  await shop.last().click()
  assert.match(await page.locator('#chooser').innerText(), /Reconnect the drive or computer[\s\S]*Choose a color/)
  assert.equal(await page.locator('#chooser a, #chooser .choice').count(), 0)
  await page.keyboard.press('Escape')
  assert.equal(await rows.filter({ hasText: 'Posters' }).getAttribute('href'), 't3code://new/draft?environmentId=white&projectId=p%3A2')
  assert.match(await page.locator('#environment-hint').innerText(), /Settings → Environments/)
  if (linksOnly) assert.equal(await page.locator('.item button.quick').count(), 0)
  await rows.filter({ hasText: 'Blank' }).click()
  const chooser = page.locator('#chooser')
  assert.match(await chooser.innerText(), /Reconnect the drive or computer/)
  assert.equal(await chooser.locator('a, .choice').count(), 0)
  await page.keyboard.press('Escape')
  const search = page.locator('#search')
  await search.fill('NORTH')
  assert.equal(await rows.count(), 3)
  // The count in the header covers every machine. Its filter leaves the search.
  await page.locator('.more').click()
  assert.equal(await search.inputValue(), '')
  const all = Number((await page.locator('.more').innerText()).slice(1)) + 1
  assert.equal(await rows.count(), all)
  await page.locator('.more').click()
  await search.fill('NORTH')
  await rows.filter({ hasText: 'Gifts' }).click()
  assert.equal(await chooser.locator('a.chat').count(), 2)
  assert.equal(await chooser.locator('.choice').getAttribute('href'), 't3code://new/draft?environmentId=white&projectId=project')
  await page.keyboard.press('Escape')
  await search.fill('')
  await page.locator('#settings-button').click()
  await page.locator('#manage').click()
  await page.locator('#find-name').fill('south')
  await page.locator('.project-name').first().waitFor()
  assert.equal(await page.locator('.project-name').count(), 2)
  assert.equal(await page.locator('.project-name .machine').first().textContent(), 'South')
  await page.locator('.project-name').first().click()
  assert.match(await page.locator('#edit-title').innerText(), /South/)
  await page.locator('#edit-name').fill('Winter catalog')
  await page.locator('#save-name').click()
  await page.locator('#editor').waitFor({ state: 'hidden' })
  await page.locator('#names .close').click()
  await page.locator('#settings .close').click()
  await page.reload()
  const renamed = rows.filter({ hasText: 'Winter catalog' })
  await renamed.waitFor()
  assert.match(await renamed.innerText(), /South.*out of date/s)
  assert.equal(await shop.filter({ hasText: 'North' }).count(), 1)
  if (mobile && linksOnly) {
    for (const code of Object.keys(languages)) {
      await page.locator('#settings-button').click()
      await page.locator('#language').selectOption(code)
      await page.waitForFunction(code => document.documentElement.lang === code, code)
      await page.locator('#settings .close').click()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, code)
      assert.ok(await rows.evaluateAll(rows => rows.every(node => {
        const name = node.querySelector('.name')
        const machine = node.querySelector('.machine')
        return name && machine && name.clientWidth > 18 && machine.clientWidth > 12
      })), code)
    }
  }
  assert.deepEqual(opens, [])
}
