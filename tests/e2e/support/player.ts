import { expect, type Page } from '@playwright/test'
import { waitForSidebarSettled } from './shell'

/** Advanced controls live in the same topbar popover at either sidebar width. */
export async function openPlayerControls(page: Page) {
  await waitForSidebarSettled(page)
  const trigger = page.getByRole('button', { name: /^音频控制 ·/ })
  if (await trigger.getAttribute('aria-expanded') !== 'true') {
    await trigger.focus()
    await page.keyboard.press('Enter')
  }
  const controls = page.getByRole('dialog', { name: '音频控制', exact: true })
  await expect(controls).toBeVisible()
  return controls
}
