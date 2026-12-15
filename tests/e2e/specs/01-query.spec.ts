import { expect, test } from '../fixtures'
import { EXPECT } from '../data/dataset'
import { queryUrl, runTableSql, sqlRecords, visit, waitSql } from '../helpers'

test.describe('table query', () => {
  test('aggregates by severity with exact counts', { tag: '@smoke' }, async ({ app }) => {
    const sql =
      'SELECT severity_text, count(*) AS c FROM opentelemetry_logs GROUP BY severity_text ORDER BY severity_text'
    const response = waitSql(app, 'GROUP BY severity_text')
    await runTableSql(app, sql)
    const { columns, rows } = await sqlRecords(await response)
    expect(columns).toEqual(['severity_text', 'c'])
    expect(rows).toEqual([
      ['ERROR', EXPECT.logs.error],
      ['INFO', EXPECT.logs.info],
      ['WARN', EXPECT.logs.warn],
    ])
    // Keep-alive page: earlier results stay mounted, so match the row by content.
    await expect(app.locator('.vxe-body--row', { hasText: 'ERROR' }).first()).toContainText(String(EXPECT.logs.error))
  })

  test('first paint runs a queryId share link', async ({ app }) => {
    const sql =
      'SELECT severity_text, count(*) AS c FROM opentelemetry_logs GROUP BY severity_text ORDER BY severity_text'
    // A new tab in the same context is a real first paint. The shared `app` page is only ever
    // router-navigated, which is exactly why a gate that watched only for id *changes* passed
    // e2e while share links / reloads / new tabs never ran.
    const page = await app.context().newPage()
    try {
      const response = waitSql(page, 'GROUP BY severity_text')
      await page.goto(`/#${queryUrl(sql)}`)
      const { rows } = await sqlRecords(await response)
      expect(rows.length).toBeGreaterThan(0)
      // The linked SQL must reach the editor, not be replaced by the last session's `queryCode`.
      await expect(page.locator('.cm-content').first()).toContainText('GROUP BY severity_text')
    } finally {
      await page.close()
    }
  })

  test('scrolls through a limited result without a numbered pager', async ({ app }) => {
    const sql = 'SELECT "timestamp", message FROM opentelemetry_logs ORDER BY "timestamp" DESC LIMIT 100'
    const response = waitSql(app, sql)
    await runTableSql(app, sql)
    expect((await sqlRecords(await response)).rows).toHaveLength(EXPECT.logs.total)

    const grid = app.locator('.query-result-table-container:visible').last()
    await expect(grid.getByText('e2e-log-58', { exact: true }).first()).toBeVisible()
    await expect(grid.locator('.dg-pager')).toHaveCount(0)
    await grid.locator('.vxe-table--scroll-y-handle').evaluate((scrollbar) => {
      scrollbar.scrollTop = scrollbar.scrollHeight
    })
    await expect(grid.getByText('e2e-log-00', { exact: true }).first()).toBeVisible()
    await expect(grid.locator('.dg-load-more')).toHaveCount(0)
  })

  test('keeps the scroll position and matching total as time pages are appended', async ({ app }) => {
    const select = 'SELECT greptime_timestamp, instance FROM e2e_cpu_usage'
    const sql = `${select} ORDER BY greptime_timestamp DESC, instance DESC`
    const schema = {
      column_schemas: [
        { name: 'greptime_timestamp', data_type: 'TimestampMillisecond' },
        { name: 'instance', data_type: 'String' },
      ],
    }
    const routePattern = '**/v1/sql*'
    let page = 0
    let countRequests = 0
    await app.route(routePattern, async (route) => {
      const statement = new URLSearchParams(route.request().postData() ?? '').get('sql') ?? ''
      if (statement === 'SELECT COUNT(*) FROM e2e_cpu_usage') {
        countRequests += 1
        const output = [
          { records: { schema: { column_schemas: [{ name: 'count', data_type: 'Int64' }] }, rows: [[2020]] } },
        ]
        return route.fulfill({ json: { output } })
      }
      if (!statement.startsWith(select)) return route.fallback()
      const current = page++
      const rows = Array.from({ length: current < 2 ? 1001 : 20 }, (_, index) => [
        1700000000000 - current * 1000 - index,
        current < 2 ? 'host' : 'host-with-a-long-name-'.repeat(12),
      ])
      return route.fulfill({ json: { output: [{ records: { schema, rows } }] } })
    })

    try {
      await runTableSql(app, sql)
      const grid = app.locator('.query-result-table-container:visible').last()
      const scrollbar = grid.locator('.vxe-table--scroll-y-handle')
      const more = grid.locator('button.dg-load-more')
      const counter = app.locator('.result-container:visible .result-row-count').last()
      const offset = () => scrollbar.evaluate((element) => element.scrollTop)
      const height = () => scrollbar.evaluate((element) => element.scrollHeight)
      const counts = await app.evaluate(() =>
        [1000, 2000, 2020].map((n) => `${n.toLocaleString()} / ${Number(2020).toLocaleString()}`)
      )
      await expect(grid.getByText('host', { exact: true }).first()).toBeVisible()
      await expect(counter).toContainText(counts[0])

      for (const nextPage of [2, 3]) {
        await scrollbar.evaluate((element) => {
          element.scrollTop = element.scrollHeight
        })
        await expect(more).toBeEnabled()
        const before = await offset()
        const beforeHeight = await height()
        expect(before).toBeGreaterThan(0)
        await more.click()
        await expect.poll(height).toBeGreaterThan(beforeHeight)
        await expect(more).toBeHidden()
        await expect
          .poll(async () => Math.abs((await offset()) - before), { message: `Scroll position after page ${nextPage}` })
          .toBeLessThanOrEqual(2)
        await expect(counter).toContainText(counts[nextPage - 1])
        expect(page).toBe(nextPage)
      }
      expect(countRequests).toBe(1)
    } finally {
      await app.unroute(routePattern)
    }
  })

  test('lists the seeded tables in the sidebar', async ({ app }) => {
    await visit(app, queryUrl())
    await Promise.all(
      ['opentelemetry_logs', 'web_trace_demo', 'e2e_cpu_usage'].map((table) =>
        expect(app.getByText(table).first()).toBeVisible()
      )
    )
  })
})
