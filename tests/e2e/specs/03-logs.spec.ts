import { expect, test, recordPagingFailure } from '../fixtures'
import { EXPECT } from '../data/dataset'
import { SEED_START, timeRangeQuery, utcTimestamp } from '../env'
import { logsUrl, visit, waitSql } from '../helpers'
import { dbTotal, expectPageShown, expectPageTotal } from '../oracle'

const LOGS_SELECT = /^\s*SELECT \* FROM .*opentelemetry_logs/i

/**
 * Navigates and waits for the page's own query.
 *
 * The response is a synchronisation point only: every expectation below is either what the page
 * reports to the user, or what the database really holds. Restyling the generated SQL must not
 * fail these tests; rendering the wrong rows must.
 */
async function openLogs(app: Parameters<typeof visit>[0], url: string) {
  const response = waitSql(app, LOGS_SELECT)
  await visit(app, url)
  await response
}

test.describe('logs query', () => {
  test('merged headers wait for a result schema and remain visible for zero rows', async ({ app }) => {
    await visit(app, '/dashboard/logs-query')
    const merged = app.getByRole('checkbox', { name: 'Merged columns' })
    const grid = app.locator('#log-table-container')
    const empty = grid.locator('.dg-empty:visible')
    const headers = grid.locator('.vxe-header--column:visible')
    const wasMerged = await merged.isChecked()
    try {
      if (!wasMerged) await app.getByText('Merged columns', { exact: true }).click()
      await expect(merged).toBeChecked()
      await expect(empty).toBeVisible()
      await expect(headers).toHaveCount(0)

      await visit(app, '/dashboard/logs-query')
      await expect(merged).toBeChecked()
      await expect(empty).toBeVisible()
      await expect(headers).toHaveCount(0)

      const sql = 'SELECT severity_text FROM opentelemetry_logs WHERE 1 = 0'
      const response = waitSql(app, sql)
      await visit(
        app,
        `/dashboard/logs-query?editorType=text&timeLength=-1&editorSql=${encodeURIComponent(sql)}&queryId=empty-logs`
      )
      await response
      await expect(empty).toBeVisible()
      await expect(headers.filter({ hasText: 'message' }).first()).toBeVisible()
    } finally {
      if (!wasMerged && (await merged.isChecked())) await app.getByText('Merged columns', { exact: true }).click()
    }
  })

  test('lists every row in the grid', async ({ app }) => {
    await openLogs(app, logsUrl())
    await expectPageTotal(app, await dbTotal())
    await expect(app.locator('.vxe-body--row').first()).toContainText('e2e-log-')
  })

  test('severity and service filters combine', async ({ app }) => {
    const condition = `"severity_text" = 'WARN' AND "service_name" = 'svc-b'`
    const expected = await dbTotal(condition)
    await openLogs(
      app,
      logsUrl({
        conditions: [
          { field: 'severity_text', operator: '=', value: 'WARN' },
          { field: 'service_name', operator: '=', value: 'svc-b' },
        ],
      })
    )
    // WARN is i % 5 == 3; svc-b is odd i. Odd i with i % 5 == 3: 3, 13, ..., 53 => 6 rows.
    expect(expected).toBe(6)
    await expectPageTotal(app, expected)
    await expect(app.locator('.vxe-body--row')).toHaveCount(expected)
  })

  // The builder wraps LIKE values in %...% itself.
  test('LIKE filter on the message', async ({ app }) => {
    const expected = await dbTotal(`"message" LIKE '%e2e-log-0%'`)
    await openLogs(app, logsUrl({ conditions: [{ field: 'message', operator: 'LIKE', value: 'e2e-log-0' }] }))
    await expectPageTotal(app, expected)
    await expect(app.locator('.vxe-body--row')).toHaveCount(expected)
  })

  test('absolute window keeps only the first half hour', async ({ app }) => {
    const end = SEED_START + 1799
    const expected = await dbTotal(
      `"timestamp" >= '${utcTimestamp(SEED_START)}' AND "timestamp" <= '${utcTimestamp(end)}'`
    )
    await openLogs(app, logsUrl({ timeQuery: timeRangeQuery(SEED_START, end) }))
    await expectPageTotal(app, expected)
  })

  test('empty window reports zero rows instead of spinning forever', async ({ app }) => {
    await openLogs(app, logsUrl({ timeQuery: timeRangeQuery(1_600_000_000, 1_600_003_600) }))
    await expectPageTotal(app, 0)
    await expect(app.locator('.vxe-body--row')).toHaveCount(0)
  })

  test('the result header honours the query limit', async ({ app }) => {
    await openLogs(app, logsUrl({ limit: 10 }))
    await expectPageShown(app, 10)
  })

  test('keeps the scroll position and matching total when appending any-time logs', async ({ app }) => {
    await openLogs(app, logsUrl({ limit: 25, timeQuery: 'timeLength=-1' }))
    await expectPageShown(app, 25)
    await expectPageTotal(app, 60)
    const grid = app.locator('#log-table-container')
    const scrollbar = grid.locator('.vxe-table--scroll-y-handle')
    const more = grid.locator('button.dg-load-more')
    const offset = () => scrollbar.evaluate((el) => el.scrollTop)
    const append = async (expected: number) => {
      await scrollbar.evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      await expect(more).toBeEnabled()
      await expect
        .poll(() => scrollbar.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
        .toBeLessThanOrEqual(1)
      const before = await offset()
      expect(before).toBeGreaterThan(0)
      await more.click()
      await expectPageShown(app, expected)
      await expect(more).toBeHidden()
      await expectPageTotal(app, 60)
      await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThanOrEqual(2)
    }
    await append(50)
    await append(60)
  })

  test('retries a failed continuation with the same cursor', async ({ app }) => {
    await openLogs(app, logsUrl({ limit: 5 }))
    await expectPageShown(app, 5)
    const grid = app.locator('#log-table-container')
    const more = grid.locator('button.dg-load-more')
    const pattern = '**/v1/sql*'
    const requests: string[] = []
    await app.route(pattern, async (route) => {
      const sql = new URLSearchParams(route.request().postData() ?? '').get('sql') ?? ''
      if (!LOGS_SELECT.test(sql)) return route.fallback()
      requests.push(sql)
      if (requests.length === 1) return route.fulfill({ json: { output: [] } })
      return route.fallback()
    })
    try {
      await grid.locator('.vxe-table--scroll-y-handle').evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      await recordPagingFailure(app, async () => {
        await more.click()
        await expect(more).toContainText(/retry|重试|再試行/i)
      })
      await more.press('Enter')
      await expectPageShown(app, 10)
      expect(requests).toHaveLength(2)
      expect(requests[0]).toBe(requests[1])
    } finally {
      await app.unroute(pattern)
    }
  })

  test('honours an explicit text editor limit without requesting another page', async ({ app }) => {
    const sql = 'SELECT * FROM opentelemetry_logs ORDER BY "timestamp" asc LIMIT 5'
    const response = waitSql(app, sql)
    await visit(
      app,
      `/dashboard/logs-query?editorType=text&timeLength=-1&editorSql=${encodeURIComponent(sql)}&queryId=logs-limit-five`
    )
    await response
    await expectPageShown(app, 5)
    await expectPageTotal(app, 5)
    await expect(app.locator('#log-table-container button.dg-load-more')).toHaveCount(0)
  })

  test('renders quotes, angle brackets and emoji literally', async ({ app }) => {
    await openLogs(app, logsUrl())
    // Row 0 is the newest seed row (DESC by timestamp) and carries the tricky message: an
    // unescaped render turns `<b>x</b>` into bold text (or drops the row) and fails here.
    await expect(app.locator('.vxe-body--row').first()).toContainText(EXPECT.logs.tricky)
  })
})
