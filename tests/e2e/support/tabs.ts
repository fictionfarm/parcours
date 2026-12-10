import { expect, type Locator, type Page } from '@playwright/test'

/** Follow the single Tab stop and automatic arrow-key activation of FilterTabs. */
export async function selectTabWithKeyboard(page: Page, tablist: Locator, name: string) {
  const selected = tablist.getByRole('tab', { selected: true })
  await expect(selected).toHaveAttribute('tabindex', '0')
  for (let step = 0; step < 100 && !await selected.evaluate((element) => element === document.activeElement); step++) {
    await page.keyboard.press('Tab')
  }
  await expect(selected).toBeFocused()
  await page.keyboard.press('Home')
  const labels = await tablist.getByRole('tab').allTextContents()
  const index = labels.indexOf(name)
  expect(index, `必须存在页签 ${name}`).toBeGreaterThanOrEqual(0)
  for (let step = 0; step < index; step++) await page.keyboard.press('ArrowRight')
  const target = tablist.getByRole('tab', { name, exact: true })
  await expect(target).toBeFocused()
  await expect(target).toHaveAttribute('aria-selected', 'true')
}
