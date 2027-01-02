import type { FrameLocator, Page } from 'playwright'

/** Groups start folded and then show only projects with news. Open all of them. */
export async function unfold(page: Page | FrameLocator) {
  await page.locator('.fold:visible').first().waitFor()
  const closed = page.locator('.fold[aria-expanded=false]:visible')
  while (await closed.count()) await closed.first().click()
}
