import { expect, test } from '@playwright/test'
import { BASE_URL } from '../env'

test('the status bar opens connection settings without applying unsaved host edits', async ({ page }) => {
  await page.route('**/v1/**', (route) =>
    route.fulfill({
      json: { output: [{ records: { schema: { column_schemas: [{ name: 'Database' }] }, rows: [['public']] } }] },
    })
  )
  await page.goto(`${BASE_URL}/#/dashboard/query`)
  const host = page.locator('.footer-host')
  const drawer = page.locator('.settings-drawer')
  const address = drawer.locator('input').first()
  await expect(host).toContainText(BASE_URL)
  await host.hover()
  await expect(page.locator('.arco-tooltip-content:visible')).toContainText(BASE_URL)
  await host.click()
  await expect(address).toBeFocused()
  await expect(address).toHaveValue(await host.innerText())
  await address.fill('https://example.invalid')
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await expect(host).toContainText(BASE_URL)
  await page.locator('.footer-timezone').click()
  await expect(address).toHaveValue(await host.innerText())
})
