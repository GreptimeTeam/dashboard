import { expect, test } from '@playwright/test'
import { BASE_URL } from '../env'

const actions = ['run', 'explain']
actions.forEach((action) => {
  test(`${action} reveals an offscreen statement without moving the caret or showing a tooltip`, async ({ page }) => {
    const records = { schema: { column_schemas: [{ name: 'value', data_type: 'String' }] }, rows: [['public']] }
    await page.route('**/v1/**', (route) => route.fulfill({ json: { output: [{ records }], execution_time_ms: 1 } }))
    await page.goto(`${BASE_URL}/#/dashboard/query`)
    const editor = page.locator('.query-editor-surface .cm-content:visible').first()
    await editor.click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.insertText(Array.from({ length: 100 }, (_, i) => `SELECT ${i + 1};`).join('\n'))

    const button = page.locator(`.${action}-query-btn`)
    const scroller = page.locator('.query-editor-surface .cm-scroller:visible').first()
    const target = editor.locator('.cm-stmt-current-line')
    await expect(button).toContainText('#100')
    await expect(target).toBeInViewport()
    const background = await target.evaluate((line) => getComputedStyle(line).backgroundColor)
    await scroller.evaluate((element) => {
      element.scrollTop = 0
    })
    await expect(target).not.toBeInViewport()

    await button.hover()
    await expect(target).toBeInViewport()
    await expect(target).toHaveText('SELECT 100;')
    await expect(target).not.toHaveCSS('background-color', background)
    await expect(page.locator('.arco-tooltip-content:visible, .code-tooltip:visible')).toHaveCount(0)
    await page.mouse.move(0, 0)
    await expect(target).toHaveCSS('background-color', background)
    await expect(button).toContainText('#100')
  })
})
