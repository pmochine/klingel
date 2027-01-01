import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Page } from 'playwright'
import { languages } from '../public/languages.js'

function luminance(color: number[]) {
  const values = color.map(channel => {
    const n = channel / 255
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * values[0]! + 0.7152 * values[1]! + 0.0722 * values[2]!
}

function minimumContrast(colors: Record<string, string>) {
  const rgb = (key: string) => colors[key]!.slice(1).match(/../g)!.map(part => parseInt(part, 16))
  let minimum = Infinity
  for (const bg of ['paper', 'surface', 'control', 'hover', 'selected']) {
    if (!colors[bg]) continue
    const base = rgb(bg)
    const b = luminance(base)
    for (const fg of ['ink', 'muted', 'needs', 'working', 'done', 'failed', 'quiet']) {
      const text = fg === 'quiet' ? rgb('ink').map((n, i) => 0.75 * n + 0.25 * base[i]!) : rgb(fg)
      const a = luminance(text)
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      assert.ok(ratio >= 4.5, `${fg} on ${bg} has contrast ${ratio}`)
      minimum = Math.min(minimum, ratio)
    }
  }
  return minimum
}

async function checkIcons(page: Page) {
  const favicons = await page.locator('link[rel=icon]').evaluateAll(links => links.map(link => link.getAttribute('href')))
  assert.deepEqual(favicons, ['/icon-192.png', '/icon.svg'])
  const sizes = await page.evaluate(async () => {
    const manifest = await (await fetch('/manifest.webmanifest')).json()
    const files = manifest.icons.filter((icon: { purpose: string }) => icon.purpose.includes('maskable'))
    const images = [document.querySelector<HTMLLinkElement>('link[rel=apple-touch-icon]')!.href,
      ...files.map((icon: { src: string }) => icon.src)]
    return Promise.all(images.map(async src => {
      const image = new Image()
      image.src = src
      await image.decode()
      const canvas = document.createElement('canvas')
      const size = canvas.height = canvas.width = image.naturalWidth
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      const pixels = context.getImageData(0, 0, size, size).data
      let peak = 0
      for (let i = 0; i < pixels.length; i += 4) {
        const value = pixels[i]!
        if (value !== pixels[i + 1] || value !== pixels[i + 2] || pixels[i + 3] !== 255) throw Error('Unexpected color')
        if (!value) continue
        peak = Math.max(peak, value)
        const x = Math.abs(i / 4 % size + 0.5 - size / 2)
        const y = Math.abs(Math.floor(i / 4 / size) + 0.5 - size / 2)
        if (Math.hypot(x + 0.5, y + 0.5) > size * 0.4) throw Error('Icon outside the maskable area')
      }
      if (peak !== 245 || size !== image.naturalHeight) throw Error('Unexpected artwork')
      return size
    }))
  })
  assert.deepEqual(sizes, [180, 192, 512])
}

export async function checkThemes(page: Page, origin: string) {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(origin)
  await page.locator('.lane-row').first().waitFor()
  await checkIcons(page)
  const button = page.locator('#settings-button')
  const mode = page.locator('#mode')
  const palette = page.locator('#palette')
  const scheme = (value: string) => page.waitForFunction(value => document.documentElement.dataset.scheme === value, value)
  await page.keyboard.press('Tab')
  assert.ok(await button.evaluate(node => node === document.activeElement))
  await page.keyboard.press('Enter')
  assert.equal(await mode.inputValue(), 'system')
  assert.equal(await palette.inputValue(), 'original')
  for (const id of ['language', 'mode', 'palette']) {
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement?.id), id)
  }
  await page.emulateMedia({ colorScheme: 'dark' })
  await scheme('dark')
  let minimum = Infinity
  for (const value of ['light', 'dark']) {
    await mode.selectOption(value)
    await page.emulateMedia({ colorScheme: value === 'light' ? 'dark' : 'light' })
    await scheme(value)
    const seen = new Set<string>()
    for (const name of ['original', 'door', 'plum', 'sand', 'forest']) {
      await palette.selectOption(name)
      const colors = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement)
        const keys = ['paper', 'surface', 'control', 'hover', 'selected', 'ink', 'muted', 'needs', 'working', 'done', 'failed']
        return Object.fromEntries(keys.map(key => [key, style.getPropertyValue('--' + key).trim()]))
      })
      assert.equal(await page.locator('meta[name=theme-color]').getAttribute('content'), colors.paper)
      if (name === 'original') assert.equal(colors.paper, value === 'light' ? '#fafafa' : '#000000')
      else minimum = Math.min(minimum, minimumContrast(colors))
      seen.add(colors.paper!)
    }
    assert.equal(seen.size, 5)
  }

  // Check the saved choice as soon as the parser reaches the body, before the app starts.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.body) return
      observer.disconnect()
      document.body.dataset.firstColor = getComputedStyle(document.documentElement).backgroundColor
    })
    observer.observe(document, { childList: true, subtree: true })
  })
  const background = await page.locator('html').evaluate(node => getComputedStyle(node).backgroundColor)
  await page.reload()
  await page.locator('.lane-row').first().waitFor()
  assert.equal(await page.locator('body').getAttribute('data-first-color'), background)
  assert.equal(await mode.inputValue(), 'dark')
  assert.equal(await palette.inputValue(), 'forest')
  await button.click()
  await palette.selectOption('original')
  await mode.selectOption('system')
  await scheme('light')
  await page.keyboard.press('Escape')
  await page.locator('#settings').waitFor({ state: 'hidden' })
  console.log(`Five palettes, both modes, live system changes, saved first paint. Minimum new contrast ${minimum.toFixed(2)}:1`)
}

async function checkLabels(page: Page, code: string) {
  const clipped = await page.evaluate(() => {
    const labels = 'h1, h2, .detail, .state, time, button, .name, summary, footer, #settings, #settings label, #names, #editor, .edit-field, #edit-form p, #names p'
    const result = Array.from(document.querySelectorAll(labels)).filter(node =>
      node.clientWidth > 1 && node.scrollWidth > node.clientWidth + 1).map(node => node.textContent)
    if (document.documentElement.scrollWidth > innerWidth) result.push('page')
    const button = document.getElementById('settings-button')!
    if (document.getElementById('views')!.offsetTop > button.offsetTop + button.offsetHeight) result.push('view switch')
    return result
  })
  assert.deepEqual(clipped, [], code + ' labels')
}

export async function checkLanguages(page: Page, origin: string) {
  const menu = page.locator('#language')
  const settings = page.locator('#settings-button')
  const html = page.locator('html')
  const wait = (code: string) => page.waitForFunction(code => document.documentElement.lang === code, code)
  await page.goto(origin)
  await page.locator('.lane-row').first().waitFor()
  assert.equal(await html.getAttribute('lang'), 'de')
  assert.equal(await menu.inputValue(), '')
  await page.locator('.lane-row').first().click()
  for (const code of Object.keys(languages)) {
    const translations = JSON.parse(readFileSync(new URL('../public/locales/' + code + '.json', import.meta.url), 'utf8'))
    await settings.click()
    await menu.selectOption(code)
    await wait(code)
    assert.equal(await html.getAttribute('dir'), code === 'ar' ? 'rtl' : 'ltr')
    assert.ok(await page.locator('#settings select').evaluateAll(nodes =>
      nodes.every(node => node.getBoundingClientRect().height >= 44)))
    assert.equal(await page.locator('#settings-title').textContent(), translations.settings)
    assert.equal(await page.locator('footer').textContent(), translations.unofficial)
    assert.equal(await page.locator('#search').getAttribute('placeholder'), translations.search)
    assert.equal(await page.locator('.row .name bdi').first().textContent(), 'Online shop')
    assert.deepEqual(await page.locator('.lane-row .detail bdi').allTextContents(), ['Online shop', 'Summer fair', 'Kitchen'])
    assert.equal(await page.locator('.row .state').first().textContent(), translations.needs_input)
    await checkLabels(page, code)
    await page.locator('#manage').tap()
    await page.locator('.project-name').first().waitFor()
    assert.equal(await page.locator('#names-title').textContent(), translations.manage)
    assert.equal(await page.locator('.name-row').count(), 17)
    await checkLabels(page, code)
    await page.locator('.project-name').first().tap()
    assert.equal(await page.locator('#edit-title').textContent(), translations.editProject)
    assert.equal(await page.locator('#name-scope').textContent(),
      translations.nameScope.replace('{product}', await page.locator('h1').textContent()))
    assert.equal(await page.locator('#edit-name').inputValue(), 'Online shop')
    assert.equal(await page.locator('#save-name').textContent(), translations.save)
    await checkLabels(page, code)
    await page.locator('#editor .close').tap()
    await page.locator('#names .close').tap()
    await page.locator('#settings').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('#view-all').click()
    await checkLabels(page, code)
    const first = page.locator('summary').first()
    await first.tap()
    assert.equal(await first.locator('.state').innerText(), await page.locator('#needed').innerText(), code)
    await checkLabels(page, code)
    await first.tap()
    await page.locator('#view-waiting').click()
  }
  await page.reload()
  await page.locator('.lane-row').first().waitFor()
  assert.equal(await html.getAttribute('lang'), Object.keys(languages).at(-1))
  await settings.click()
  await menu.selectOption('')
  await wait('de')
  assert.equal(await page.evaluate(() => localStorage.getItem('language')), null)
  // With storage blocked, both settings still work for this visit.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Blocked') } })
  })
  await page.reload()
  await page.locator('.lane-row').first().waitFor()
  await settings.click()
  await menu.selectOption('ja')
  await wait('ja')
  await page.locator('#mode').selectOption('dark')
  assert.equal(await html.getAttribute('data-scheme'), 'dark')
  console.log('All languages, both views, the name editor at 390 px, automatic choice, reload and blocked storage checked')
}
