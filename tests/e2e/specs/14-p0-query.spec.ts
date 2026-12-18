import { test, expect, recordPagingFailure } from '../fixtures'
import { ACTIVE_RESULT, queryUrl, visit, runTableSql, runInCurrentEditor, waitSql } from '../helpers'
import { E2E_DB, SEED_START, utcTimestamp } from '../env'
import { queryRows, runSql } from '../data/sql'

test('column shortcut uses the refreshed schema across databases without replacing the editor', async ({ app }) => {
  const second = 'schema_e2e_' + Date.now()
  const table = 'e2e_tag_' + Date.now()
  await runSql(`CREATE DATABASE ${second}`)
  try {
    for (const [database, field] of [
      [E2E_DB, 'severity_text'],
      [second, 'region_name'],
    ]) {
      const target = `${database}.${table}`
      await runSql(`CREATE TABLE ${target} (ts TIMESTAMP TIME INDEX, ${field} STRING, PRIMARY KEY(${field}))`)
      const rows = Array.from({ length: 60 }, (_, i) => {
        const tag = database === second ? 'west' : ['INFO', 'INFO', 'INFO', 'WARN', 'ERROR'][i % 5]
        return `(now() - INTERVAL '${i + 1} seconds','${tag}')`
      })
      await runSql(`INSERT INTO ${target} VALUES ${rows.join(',')}`)
    }
    await visit(app, queryUrl())
    const editor = app.locator('.cm-content').first()
    await editor.click()
    await app.keyboard.press('ControlOrMeta+A')
    await app.keyboard.insertText('SELECT 42;')
    const choose = async (db: string) => {
      await app.locator('.table-sidebar-db').click()
      await app.locator('.arco-select-option:visible').getByText(db, { exact: true }).click()
    }
    const execute = async (field: string) => {
      await app.locator('.table-sidebar-refresh').click()
      const tableRow = app.locator(`.table-tree [data-table="${table}"]`)
      await tableRow.click()
      const col = app.locator('.table-tree .data-title.columns').filter({ hasText: field })
      await col.hover()
      await col.locator('..').locator('.menu-button').click()
      await app.locator('.short-cut-btn:visible').filter({ hasText: 'Count by value (15m)' }).click()
      await expect(editor).toContainText('SELECT 42;')
      await expect(editor).toContainText(`GROUP BY "${field}"`)
      const done = waitSql(app, `GROUP BY "${field}"`)
      await app
        .getByRole('button', { name: /Run Query/i })
        .first()
        .click()
      await done
    }
    const rows = app.locator(ACTIVE_RESULT + ' .vxe-body--row')
    await execute('severity_text')
    for (const [tag, count] of [
      ['INFO', '36'],
      ['WARN', '12'],
      ['ERROR', '12'],
    ]) {
      await expect(rows.filter({ hasText: tag }).getByText(count, { exact: true })).toBeVisible()
    }
    await choose(second)
    await execute('region_name')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('west')
    await expect(rows.first()).toContainText('60')
    await choose(E2E_DB)
  } finally {
    await runSql(`DROP TABLE IF EXISTS ${E2E_DB}.${table}`)
    await runSql(`DROP DATABASE ${second}`)
  }
})

test('real pages preserve tied timestamps across retry and a late response stays in its tab', async ({ app }) => {
  const table = 'e2e_paging_p0'
  const target = E2E_DB + '.' + table
  await runSql(`CREATE TABLE IF NOT EXISTS ${target} (ts TIMESTAMP TIME INDEX, row_key STRING, PRIMARY KEY(row_key))`)
  // Groups of three span both the 1000th and 2000th row boundaries.
  const data = Array.from(
    { length: 2013 },
    (_, i) => `('${utcTimestamp(SEED_START + Math.floor(i / 3))}','k${String(i).padStart(4, '0')}')`
  )
  await runSql(`INSERT INTO ${target} VALUES ${data.join(',')}`)
  const sql = `SELECT ts, row_key FROM ${table} ORDER BY ts ASC, row_key ASC`
  const reference = await queryRows(sql, E2E_DB)
  expect(reference).toHaveLength(data.length)
  expect(reference[999][0]).toBe(reference[1000][0])
  const keys = reference.map((row) => row[1])
  const result = app.locator(ACTIVE_RESULT)
  const more = result.locator('.dg-load-more')
  const verify = async (size: number) => {
    const counts = await app.evaluate((n) => n.toLocaleString(), size)
    await expect(result.locator('.result-row-count')).toContainText(counts + ' / ')
    // Export observes the entire loaded result, including virtual rows outside the viewport.
    const download = app.waitForEvent('download')
    await result.locator('button:has(use[href="#derive14"])').click()
    const stream = await (await download).createReadStream()
    let csv = ''
    for await (const chunk of stream) csv += chunk.toString()
    expect(
      csv
        .trim()
        .split(/\r?\n/)
        .slice(1)
        .map((line) => line.split(',')[1])
    ).toEqual(keys.slice(0, size))
  }
  const bottom = async () => {
    await result.locator('.vxe-table--scroll-y-handle').evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect(more).toBeEnabled()
  }
  const requests: string[] = []
  let responseReady = false
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  const pattern = '**/v1/sql*'
  await app.route(pattern, async (route) => {
    const query = new URLSearchParams(route.request().postData() || '').get('sql') || ''
    if (!query.includes(`SELECT ts, row_key FROM ${table}`) || !query.includes('WHERE')) return route.fallback()
    requests.push(query)
    if (requests.length === 1) return route.fulfill({ json: { output: [] } })
    if (requests.length === 3) {
      const response = await route.fetch()
      responseReady = true
      await hold
      return route.fulfill({ response })
    }
    return route.fallback()
  })
  try {
    await runTableSql(app, sql)
    await verify(1000)
    const tab = app.locator('.result-tab-title').filter({ hasText: table }).last()
    await bottom()
    await recordPagingFailure(app, async () => {
      await more.click()
      await expect(more).toContainText(/retry/i)
    })
    await verify(1000)
    await more.click()
    await verify(2000)
    expect(requests[1]).toBe(requests[0])
    await bottom()
    await more.click()
    await expect.poll(() => responseReady).toBe(true)
    await runInCurrentEditor(app, "SELECT 'other-result' AS marker")
    await expect(result.getByText('other-result', { exact: true })).toBeVisible()
    const done = waitSql(app, /SELECT ts, row_key FROM e2e_paging_p0/)
    release()
    await done
    await expect(result.locator('.vxe-body--row')).toHaveCount(1)
    await expect(result.getByText('other-result', { exact: true })).toBeVisible()
    await tab.click()
    await verify(data.length)
    await expect(more).toHaveCount(0)
  } finally {
    release()
    await app.unroute(pattern)
  }
})
