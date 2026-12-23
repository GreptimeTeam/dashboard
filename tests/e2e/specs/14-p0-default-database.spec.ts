import { expect, test } from '@playwright/test'
import TABLE_PAGE_SIZE from '../../../src/constants/pagination'
import { BASE_URL } from '../env'
import { queryUrl, runInCurrentEditor, visit, waitSql } from '../helpers'

test('Table Query uses its sidebar database independently of the persisted default', async ({ page }) => {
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
  const completion = waitSql(page, /table_name like '%cpu%'/i, 5000)
  const editor = page.locator('.cm-content').first()
  await editor.focus()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('SELECT * FROM cpu')
  await page.keyboard.press('Control+Space')
  expect(new URL((await completion).url()).searchParams.get('db')).toBe('analytics')
  await page.keyboard.press('Escape')
  await checkRun('analytics')
  await page
    .locator('.run-query-btn')
    .getByText(/Run Query/)
    .hover()
  await expect(page.locator('.query-preview-database:visible')).toContainText('analytics')
  await page.mouse.move(0, 0)
  const all = waitSql(page, 'SELECT 42')
  await page.locator('.run-all-btn').click()
  expect(new URL((await all).url()).searchParams.get('db')).toBe('analytics')
  await chooseSidebar('public')
  const oldResult = waitSql(page, 'SELECT 42')
  await page
    .locator('.result-container:visible button')
    .filter({ has: page.locator('use[href="#refresh"]') })
    .last()
    .click()
  expect(new URL((await oldResult).url()).searchParams.get('db')).toBe('analytics')
  await chooseSidebar('analytics')
  await page.route('**/v1/sql/analyze/stream**', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: 'event: canceled\ndata: {}\n\n' })
  )
  const explain = waitSql(page, 'EXPLAIN ANALYZE')
  await page.locator('.explain-query-btn').click()
  expect(new URL((await explain).url()).searchParams.get('db')).toBe('analytics')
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
  await checkRun('public')
  const urlRun = waitSql(page, 'SELECT 73')
  await visit(page, queryUrl('SELECT 73;'))
  expect(new URL((await urlRun).url()).searchParams.get('db')).toBe('public')
  await expect(sidebar).toContainText('public')
  await checkRun('public')
  await footer.hover()
  await expect(tip).toHaveText('Default database: analytics')
  await page.reload()
  await expect(footer).toContainText('analytics')
  await expect(sidebar).toContainText('analytics')
  await chooseSidebar('public')
  await page.locator('.query-type-select').click()
  await page.locator('.arco-select-option:visible').getByText('PromQL', { exact: true }).click()
  const promEditor = page.locator('.query-tabs .arco-tabs-content-item-active .cm-content')
  await promEditor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('up')
  await expect(promEditor).toHaveText('up')
  const prom = page.waitForRequest((req) => new URL(req.url()).pathname === '/v1/promql')
  await page.locator('.run-query-btn').click()
  expect(new URL((await prom).url()).searchParams.get('db')).toBe('public')
})

test('DDL and refresh keep the browsed database and an empty table filter', async ({ page }) => {
  const requests: string[] = []
  let failList = false
  await page.route('**/v1/**', async (route) => {
    const sql = new URLSearchParams(route.request().postData() || '').get('sql') || ''
    requests.push(sql)
    if (failList && /show databases/i.test(sql)) {
      await route.fulfill({ json: { code: 1000, error: 'Catalog unavailable' } })
      return
    }
    let rows = /like '%missing%'/i.test(sql) ? [] : [['t']]
    if (/show databases/i.test(sql)) rows = [['public'], ['analytics']]
    const records = { schema: { column_schemas: [{ name: 'table_name', data_type: 'String' }] }, rows }
    const result = /^(create|alter|drop)/i.test(sql) ? { affectedrows: 0 } : { records }
    await route.fulfill({ json: { output: [result], execution_time_ms: 1 } })
  })
  await page.goto(`${BASE_URL}/#/dashboard/query`)
  const sidebar = page.locator('.table-sidebar-db')
  const refresh = page.locator('.table-sidebar-refresh')
  await expect(sidebar).toContainText('public')
  await sidebar.click()
  await page.locator('.arco-select-option:visible').getByText('analytics', { exact: true }).click()
  const search = page.locator('.table-sidebar-search input')
  const filtered = /select table_name.*table_schema='analytics'.*like '%missing%'/i
  const searched = waitSql(page, filtered)
  await search.fill('missing')
  await searched
  await expect(page.locator('.table-tree')).toHaveCount(0)
  const checkRefresh = async (action: () => Promise<void>) => {
    requests.length = 0
    const updated = waitSql(page, filtered)
    await action()
    await updated
    await expect(refresh).not.toHaveClass(/arco-btn-loading/)
    // Editor completion also searches information_schema.tables with its own smaller limit.
    const pages = requests.filter(
      (sql) => /from information_schema.tables/i.test(sql) && sql.includes(`limit ${TABLE_PAGE_SIZE} `)
    )
    expect(pages).toHaveLength(1)
    expect(pages[0]).toMatch(filtered)
    expect(requests.some((sql) => /select count.*from information_schema.tables/i.test(sql))).toBe(false)
    await expect(sidebar).toContainText('analytics')
    await expect(search).toHaveValue('missing')
  }
  await checkRefresh(() => refresh.click())
  const create = waitSql(page, 'CREATE TABLE demo')
  await checkRefresh(() => runInCurrentEditor(page, 'CREATE TABLE demo (ts TIMESTAMP TIME INDEX);'))
  expect(new URL((await create).url()).searchParams.get('db')).toBe('analytics')
  await page.mouse.move(0, 0)
  await checkRefresh(() => runInCurrentEditor(page, 'ALTER TABLE "analytics"."t" ADD COLUMN c STRING;'))
  await page.mouse.move(0, 0)
  await checkRefresh(() => runInCurrentEditor(page, 'DROP TABLE analytics.demo;'))
  failList = true
  await checkRefresh(() => refresh.click())
  await expect(page.locator('.settings-drawer')).toBeHidden()
  await expect(page.locator('.footer-database')).toContainText('public')
})
