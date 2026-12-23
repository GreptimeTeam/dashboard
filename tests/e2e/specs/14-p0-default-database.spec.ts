import { expect, test } from '@playwright/test'
import { BASE_URL } from '../env'
import { queryUrl, runInCurrentEditor, visit, waitSql } from '../helpers'

test('browsing a database is independent of the persisted SQL default', async ({ page }) => {
  await page.route('**/v1/**', async (route) => {
    const sql = new URLSearchParams(route.request().postData() || '').get('sql') || ''
    let rows = /select table_name/i.test(sql) ? [] : [['1']]
    if (/show databases/i.test(sql)) rows = [['public'], ['analytics']]
    const records = { schema: { column_schemas: [{ name: 'value', data_type: 'String' }] }, rows }
    await route.fulfill({ json: { output: [{ records }], execution_time_ms: 1 } })
  })
  await page.goto(`${BASE_URL}/#/dashboard/query`)
  const sidebar = page.locator('.table-sidebar-db')
  const footer = page.locator('.footer-database')
  const chooseSidebar = async (db: string) => {
    await sidebar.click()
    await page.locator('.arco-select-option:visible').getByText(db, { exact: true }).click()
    await expect(page.locator('.arco-select-option:visible')).toHaveCount(0)
  }
  const checkRun = async (db: string) => {
    const response = waitSql(page, 'SELECT 42')
    await runInCurrentEditor(page, 'SELECT 42;')
    expect(new URL((await response).url()).searchParams.get('db')).toBe(db)
  }

  await expect(sidebar).toContainText('public')
  await chooseSidebar('analytics')
  const refreshed = waitSql(page, "table_schema='analytics'")
  await page.locator('.table-sidebar-refresh').click()
  await refreshed
  await expect(footer).toContainText('public')
  await checkRun('public')

  await chooseSidebar('public')
  const tip = page.locator('.arco-tooltip-content:visible').filter({ has: page.locator('.database-tip-name') })
  await footer.hover()
  await expect(tip).toHaveText('Default database: public')
  await footer.click()
  await expect(tip).toHaveCount(0)
  await footer.locator('input').fill('analy')
  await expect(page.locator('.arco-select-option:visible')).toHaveCount(1)
  await page.locator('.arco-select-option:visible').getByText('analytics', { exact: true }).click()
  await expect(footer).toContainText('analytics')
  await expect(sidebar).toContainText('public')
  await checkRun('analytics')
  await visit(page, queryUrl())
  await expect(sidebar).toContainText('public')
  await checkRun('analytics')
  await footer.hover()
  await expect(tip).toHaveText('Default database: analytics')
  await page.reload()
  await expect(footer).toContainText('analytics')
  await expect(sidebar).toContainText('analytics')
})
