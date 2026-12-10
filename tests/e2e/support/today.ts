import { expect, type Locator, type Page } from '@playwright/test'

/** 今天 (UI v7): the widgets live on the 「还想学」 screen; 今天 reopens on the screen chosen last.
 * Opens that screen with the caller's own keyboard activation and returns the named widget's link. */
export async function todayWidget(page: Page, name: RegExp, activate: (target: Locator) => Promise<void>) {
  await page.goto('/#/')
  const more = page.getByRole('navigation', { name: '还想学' }), widgets = page.getByRole('list', { name: '小组件' })
  await expect(more.or(widgets).first()).toBeVisible()
  if (await more.isVisible()) await activate(more.getByRole('button', { name: '还想学', exact: true }))
  return widgets.getByRole('link', { name })
}
