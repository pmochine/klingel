import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { unfold } from './unfold.ts'

async function focus(page: Page, selector: string) {
  await page.waitForFunction(selector => document.activeElement?.matches(selector), selector)
}

async function fits(page: Page) {
  const issues = await page.evaluate(() => {
    const small = Array.from(document.querySelectorAll('#settings :is(button, input, select)')).filter(node => {
      const { width, height } = node.getBoundingClientRect()
      return width && (height < 44 || width < 44)
    }).map(node => node.className || node.id)
    if (document.documentElement.scrollWidth > innerWidth) small.push('overflow')
    return small
  })
  assert.deepEqual(issues, [])
}

export async function editByTouch(page: Page, origin: string) {
  const posts: Record<string, unknown>[] = []
  page.on('request', request => {
    if (request.method() === 'POST') {
      assert.equal(request.url(), origin + '/api/names')
      posts.push(request.postDataJSON())
    }
  })
  const field = page.locator('#edit-name')
  const form = page.locator('#edit-form')
  const settings = page.locator('#settings')
  const project = (name: string) => page.locator('.name-row').filter({ hasText: name })
  const group = (name: string) => page.locator('#name-list .group-head').filter({ hasText: name })
  const hidden = (name: string) => page.locator('.hidden-row').filter({ hasText: name })
  async function save() {
    // Two taps in the same place would count as a double tap at this speed. Keys do not.
    await page.locator('#save-name').press('Enter')
    await form.waitFor({ state: 'hidden' })
  }
  async function hide() {
    await page.locator('#hide-entry').press('Enter')
    await form.waitFor({ state: 'hidden' })
    await focus(page, '#tab-hidden')
  }
  await page.goto(origin)
  await unfold(page)
  await page.locator('#settings-button').tap()
  await project('Online shop').waitFor()
  // Only the first group starts open, so the page stays short.
  assert.equal(await page.locator('#name-list .fold[aria-expanded=true]').count(), 1)
  assert.equal(await page.locator('main').isVisible(), false)
  await fits(page)
  await group('Business').locator('.edit').tap()
  await fits(page)
  assert.equal(await page.locator('#group-field').isVisible(), false)
  await field.fill('Discard')
  await page.goBack()
  await settings.waitFor({ state: 'hidden' })
  assert.equal(posts.length, 0)
  await page.locator('#settings-button').tap()
  await group('Business').locator('.edit').tap()
  await field.fill('工房')
  await save()
  await group('工房').waitFor()
  assert.deepEqual(Object.keys(posts[0]!).sort(), ['id', 'name', 'revision'])

  await project('Spring catalog').tap()
  await fits(page)
  await field.fill('a'.repeat(121))
  await page.locator('#save-name').tap()
  assert.ok(await page.locator('#edit-error').isVisible())
  assert.equal(posts.length, 1)
  const long = 'ورق ' + '風'.repeat(116)
  await field.fill(long)
  await page.locator('#edit-group').selectOption({ label: 'Travel' })
  await save()
  assert.deepEqual(Object.keys(posts[1]!).sort(), ['groupId', 'id', 'name', 'revision'])
  await fits(page)
  // The new group opens and the moved project keeps the focus in view.
  assert.ok(await project(long).evaluate(node => {
    const rect = node.getBoundingClientRect()
    return node === document.activeElement && rect.top >= -1 && rect.bottom <= innerHeight + 1
  }))
  await project(long).tap()
  await hide()
  assert.deepEqual(Object.keys(posts[2]!).sort(), ['hidden', 'id', 'revision'])
  const before = Number(await page.locator('#hidden-count').textContent())
  await page.locator('#tab-hidden').press('Enter')
  assert.equal(await page.locator('.hidden-row').count(), before)
  assert.match(await hidden(long).innerText(), /Travel/)
  await fits(page)
  await page.reload()
  await page.locator('#groups .fold').filter({ hasText: '工房' }).waitFor()
  await unfold(page)
  assert.equal(await page.locator('.row').count(), 12)
  assert.equal(await page.locator('.row').filter({ hasText: long }).count(), 0)
  await page.locator('#settings-button').tap()
  await page.locator('#tab-hidden').press('Enter')
  await hidden(long).locator('button').tap()
  await hidden(long).waitFor({ state: 'detached' })
  await page.locator('#tab-settings').tap()
  await unfold(page)
  await project(long).tap()
  assert.equal(await page.locator('#edit-group option:checked').textContent(), 'Travel')
  // An empty name shows what comes back.
  await field.fill('')
  assert.equal(await field.getAttribute('placeholder'), 'اسم المجلد')
  await save()
  await group('工房').locator('.edit').tap()
  await field.fill('  ')
  await save()
  await group('Business').waitFor()
  await group('Travel').locator('.edit').tap()
  await hide()
  // A hidden group is no target for a move and takes its projects with it.
  await project('Online shop').tap()
  assert.deepEqual(await page.locator('#edit-group option').filter({ hasText: 'Travel' }).count(), 0)
  await page.locator('#cancel-edit').tap()
  await page.locator('#tab-hidden').press('Enter')
  await hidden('Travel').locator('button').tap()
  await hidden('Travel').waitFor({ state: 'detached' })
  await page.locator('#back').tap()
  const moved = page.locator('#groups section').filter({ hasText: 'Travel' }).locator('.row').filter({ hasText: 'Spring catalog' })
  await moved.tap()
  await page.locator('#chooser').waitFor()
  assert.equal(await page.locator('#chats .title').first().textContent(), 'Choose cover photos')
  assert.equal(posts.length, 8)
  assert.ok(!JSON.stringify(await page.evaluate(() => localStorage)).includes(long))

  // Hiding the entire list must not strand someone at the initial setup instructions.
  await page.locator('#chooser .close').tap()
  await page.locator('#settings-button').tap()
  await page.locator('#name-list .group-head').first().waitFor()
  for (let i = 0; i < 4; i++) {
    await page.locator('#name-list .group-head .edit').first().press('Enter')
    await hide()
  }
  await page.reload()
  await page.locator('#manage-empty').waitFor()
  assert.equal(await page.locator('#command').isVisible(), false)
  await page.locator('#manage-empty').tap()
  await hidden('Business').locator('button').tap()
  await hidden('Business').waitFor({ state: 'detached' })
  await page.locator('#back').tap()
  await page.locator('#groups .fold').waitFor()
  assert.equal(await page.locator('#groups .fold .title').textContent(), 'Business')
  assert.equal(await page.locator('#manage-empty').isVisible(), false)
}

export async function editByKeyboard(page: Page, origin: string) {
  const key = (name: string) => page.keyboard.press(name)
  const field = page.locator('#edit-name')
  const settings = page.locator('#settings')
  let writes = 0
  page.on('request', request => { if (request.method() === 'POST') writes++ })
  await page.goto(origin)
  await unfold(page)
  await page.reload()
  await page.locator('.fold').first().waitFor()
  await key('Tab')
  await focus(page, '#settings-button')
  await key('Enter')
  await page.locator('.name-row').first().waitFor()
  await focus(page, '#back')
  for (const id of ['tab-settings', 'tab-hidden', 'language', 'mode', 'palette']) {
    await key('Tab')
    await focus(page, '#' + id)
  }
  const community = page.locator('#name-list .fold').filter({ hasText: 'Community' })
  await community.focus()
  await key('Enter')
  await focus(page, '.fold[aria-expanded=true]')
  const food = page.locator('.name-row').filter({ hasText: 'Food drive' })
  await food.focus()
  await key('Enter')
  await focus(page, '#edit-name')
  assert.equal(await field.inputValue(), 'Food drive')
  // Escape takes one step back at a time.
  await key('Escape')
  await focus(page, '.name-row')
  assert.ok(await food.evaluate(node => node === document.activeElement))
  await key('Enter')
  await page.keyboard.type('Ink')
  for (const selector of ['#edit-group', '#save-name', '#cancel-edit', '#hide-entry']) {
    await key('Tab')
    await focus(page, selector)
  }
  await field.press('Enter')
  await focus(page, '.name-row')
  await key('Escape')
  await focus(page, '#settings-button')
  await key('/')
  await page.keyboard.type('Ink')
  await key('Tab')
  await focus(page, '.fold')
  await key('F2')
  await focus(page, '#edit-name')
  assert.equal(await field.inputValue(), 'Community')
  await page.keyboard.type('Library')
  await key('Enter')
  await page.locator('.fold').filter({ hasText: 'Library' }).waitFor()
  await focus(page, '.fold')
  await key('Tab')
  await focus(page, '.row')
  await key('F2')
  await focus(page, '#edit-name')
  assert.equal(await field.inputValue(), 'Ink')
  await page.keyboard.type('Violet')
  const refreshed = page.waitForResponse(origin + '/api/projects')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await refreshed
  assert.equal(await field.inputValue(), 'Violet')
  await key('Enter')
  await settings.waitFor({ state: 'hidden' })
  await page.locator('.row').filter({ hasText: 'Violet' }).waitFor()
  await focus(page, '.row')
  assert.equal(writes, 3)
  assert.equal(await page.locator('#search').inputValue(), 'Violet')

  // Two projects in the same group can have the same display name. F2 still edits the focused one.
  const original = await page.locator('.row').getAttribute('data-key')
  await key('/')
  await page.keyboard.type('Summer fair')
  await key('Tab')
  await key('Tab')
  await key('F2')
  await focus(page, '#edit-name')
  await page.keyboard.type('Violet')
  await key('Enter')
  await page.locator('.row').nth(1).waitFor()
  await focus(page, '.row')
  await key('Tab') // New chat
  await key('Tab')
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.key), original)
  await key('F2')
  await focus(page, '#edit-name')
  await key('Backspace')
  await key('Enter')
  const restored = page.locator('.row').filter({ hasText: 'Food drive' })
  await restored.waitFor()
  assert.equal(await restored.getAttribute('data-key'), original)
  assert.equal(writes, 5)
}
