import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

process.env.TMPDIR = resolve('.local/tmp')
mkdirSync(process.env.TMPDIR, { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const svg = readFileSync('public/icon.svg', 'utf8')
  for (const size of [180, 192, 512]) {
    const file = size === 180 ? 'apple-touch-icon' : 'icon-' + size
    await page.setViewportSize({ width: size, height: size })
    // Leave room for the circular mask without changing the source artwork.
    await page.setContent('<style>body{margin:0;background:#000}svg{display:block;width:96%;height:auto;margin:2%}</style>' + svg)
    writeFileSync('public/' + file + '.png', await page.screenshot())
  }
} finally {
  await browser.close()
}
