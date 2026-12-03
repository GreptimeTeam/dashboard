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

  test('lists the seeded tables in the sidebar', async ({ app }) => {
    await visit(app, queryUrl())
    await Promise.all(
      ['opentelemetry_logs', 'web_trace_demo', 'e2e_cpu_usage'].map((table) =>
        expect(app.getByText(table).first()).toBeVisible()
      )
    )
  })
})
