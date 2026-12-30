import assert from 'node:assert/strict'
import type { Page } from 'playwright'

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

export async function checkThemes(page: Page, origin: string) {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(origin)
  await page.locator('.lane-row').first().waitFor()
  const button = page.locator('#settings-button')
  const mode = page.locator('#mode')
  const palette = page.locator('#palette')
  const scheme = (value: string) => page.waitForFunction(value => document.documentElement.dataset.scheme === value, value)
  await button.focus()
  await page.keyboard.press('Enter')
  assert.equal(await mode.inputValue(), 'system')
  assert.equal(await palette.inputValue(), 'original')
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
