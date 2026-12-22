import { expect, test } from '../fixtures'
import { expectChartDrawn } from '../oracle'
import { EXPECT } from '../data/dataset'
import { ACTIVE_RESULT, queryUrl, runTableSql, sqlRecords, visit, waitSql } from '../helpers'

test.describe('table query', () => {
  test('table details keep columns expanded and load statistics automatically', async ({ app }) => {
    await visit(app, queryUrl())
    const row = app.locator('.table-tree [data-table="opentelemetry_logs"]')
    const column = app.locator('.table-tree .data-title.columns').filter({ hasText: 'severity_text' })
    const panel = app.locator('.table-details-popover')
    const openDetails = async () => {
      await row.hover()
      await row.locator('.menu-button').click()
      const menu = app.locator('.arco-dropdown:visible').filter({ has: app.locator('.short-cut-btn') })
      await expect(menu.locator('.short-cut-btn').first()).toBeVisible()
      const first = menu.locator('.arco-dropdown-option').first()
      await expect(first).toHaveText(/Table details|表详情|テーブルの詳細/)
      await expect(menu.getByText(/Copy name|复制名称|名前をコピー/)).toHaveCount(0)
      await first.click()
    }

    await row.click()
    await expect(column).toBeVisible()
    const statsQuery = /COUNT\(\*\), MIN\("timestamp"\), MAX\("timestamp"\).*opentelemetry_logs/i
    const response = waitSql(app, statsQuery)
    await openDetails()
    await expect(panel.locator('.cm-content')).toContainText('opentelemetry_logs')
    await expect(column).toBeVisible()
    expect((await sqlRecords(await response)).rows[0][0]).toBe(EXPECT.logs.total)
    await expect(panel.getByText(String(EXPECT.logs.total), { exact: true })).toBeVisible()
    const reopened = waitSql(app, statsQuery)
    await openDetails()
    await expect(panel).toBeVisible()
    await reopened
    const refresh = waitSql(app, statsQuery)
    await panel.locator('.load-stats').click()
    await refresh
    await app.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(column).toBeVisible()
    await column.hover()
    await column.locator('..').locator('.menu-button').click()
    const columnMenu = app.locator('.arco-dropdown:visible').filter({ has: app.locator('.short-cut-btn') })
    await expect(columnMenu.locator('.short-cut-btn').first()).toBeVisible()
    await expect(columnMenu.getByText(/Copy name|复制名称|名前をコピー/)).toHaveCount(0)
    await row.click()
  })

  test('aggregates by severity with exact counts', async ({ app }) => {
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
    // Scope to the active result because previous query tabs remain mounted.
    const grid = app.locator(`${ACTIVE_RESULT} .query-result-table-container`).last()
    for (const [severity, count] of rows) {
      const row = grid.locator('.vxe-body--row').filter({ has: app.getByText(String(severity), { exact: true }) })
      await expect(row.getByText(String(count), { exact: true })).toBeVisible()
    }
  })

  test('switches a SQL result from grid to chart and back with the same values', async ({ app }) => {
    const sql =
      "SELECT greptime_timestamp, greptime_value AS cpu FROM e2e_cpu_usage WHERE instance = 'e2e-host-1' ORDER BY greptime_timestamp LIMIT 60"
    await runTableSql(app, sql)
    const scope = ACTIVE_RESULT
    const result = app.locator(scope).last()
    const firstRow = result.locator('.vxe-body--row').first()
    await expect(firstRow.getByText('20', { exact: true })).toBeVisible()
    const buttons = result.locator('.view-switch button')
    await buttons.last().click()
    await expectChartDrawn(app, scope)
    await result.locator('canvas').first().hover()
    await expect(app.getByText(/●\s*cpu:\s*2\d\b/)).toBeVisible()
    await buttons.first().click()
    await expect(result.locator('canvas')).toHaveCount(0)
    await expect(firstRow.getByText('20', { exact: true })).toBeVisible()
    await expect(result.locator('.result-row-count')).toHaveText(/^60\s/)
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

  test('runs only the preceding statement from a trailing comment', async ({ app }) => {
    await visit(app, queryUrl())
    const editor = app.locator('.cm-content').first()
    await editor.click()
    await app.keyboard.press('ControlOrMeta+A')
    await app.keyboard.insertText('SELECT 1; -- 第一条查询\nSELECT 2;')
    await app.keyboard.press('ArrowUp')
    await app.keyboard.press('End')
    await app.keyboard.press('ArrowLeft')
    const run = app.getByRole('button', { name: /Run Query|运行语句|クエリを実行/i }).first()
    await expect(run).toContainText('#1')
    const request = waitSql(app, /SELECT [12]\b/)
    await run.click()
    const sent = new URLSearchParams((await request).request().postData() ?? '').get('sql')
    expect(sent).toBe('SELECT 1\nLIMIT 10001;')
  })

  test('scrolls through a limited result without a numbered pager', async ({ app }) => {
    const sql = 'SELECT "timestamp", message FROM opentelemetry_logs ORDER BY "timestamp" DESC LIMIT 100'
    const response = waitSql(app, sql)
    await runTableSql(app, sql)
    expect((await sqlRecords(await response)).rows).toHaveLength(EXPECT.logs.total)

    const grid = app.locator(`${ACTIVE_RESULT} .query-result-table-container`).last()
    const counter = app.locator(`${ACTIVE_RESULT} .result-row-count`).last()
    await expect(grid.getByText('e2e-log-58', { exact: true }).first()).toBeVisible()
    await expect(counter).toHaveText(new RegExp(`^${EXPECT.logs.total}\\s`))
    await expect(grid.locator('.dg-pager')).toHaveCount(0)
    await grid.locator('.vxe-table--scroll-y-handle').evaluate((scrollbar) => {
      scrollbar.scrollTop = scrollbar.scrollHeight
    })
    await expect(grid.getByText('e2e-log-00', { exact: true }).first()).toBeVisible()
    await expect(grid.locator('.dg-load-more')).toHaveCount(0)
  })

  test('shows the total for an empty limited result', async ({ app }) => {
    const sql = 'SELECT "timestamp", message FROM opentelemetry_logs ORDER BY "timestamp" DESC LIMIT 0'
    const response = waitSql(app, sql)
    await runTableSql(app, sql)
    expect((await sqlRecords(await response)).rows).toHaveLength(0)
    await expect(app.locator(`${ACTIVE_RESULT} .result-row-count`).last()).toHaveText(/^0\s/)
  })

  test('wrapped rows fit on first paint and recover from a missed virtual scroll update', async ({ app }) => {
    const sql = 'SELECT message FROM wrapped_rows'
    const pattern = '**/v1/sql*'
    await app.route(pattern, (route) => {
      const statement = new URLSearchParams(route.request().postData() ?? '').get('sql') ?? ''
      if (!statement.startsWith(sql)) return route.fallback()
      const schema = { column_schemas: [{ name: 'message', data_type: 'String' }] }
      const rows = Array.from({ length: 800 }, (_, i) => [i % 3 ? String(i) : `${i}\nsecond\nthird\nfourth`])
      return route.fulfill({ json: { output: [{ records: { schema, rows } }] } })
    })
    const result = app.locator(ACTIVE_RESULT).last()
    const wrap = result.locator('.table-display-options .arco-checkbox').last()
    try {
      await runTableSql(app, sql)
      await expect(result.locator('.result-row-count')).toHaveText(/^800\s/)
      await wrap.click()
      const grid = result.locator('.data-grid--wrap')
      const scrollbar = grid.locator('.vxe-table--scroll-y-handle')
      await expect(scrollbar).toBeVisible()
      const measured = await scrollbar.evaluate(async (handle) => {
        const root = handle.closest('.data-grid')!
        const viewport = handle.getBoundingClientRect()
        let checked = 0
        let clipped = 0
        // Jump beyond the initial height sample and check during motion, before VXE settles.
        for (let frame = 0; frame < 24; frame += 1) {
          handle.scrollTop = 6200 + frame * 45
          await new Promise(requestAnimationFrame)
          for (const cell of root.querySelectorAll<HTMLElement>('.vxe-body--column > .vxe-cell')) {
            const rect = cell.getBoundingClientRect()
            if (rect.bottom <= viewport.top || rect.top >= viewport.bottom || !cell.innerText.includes('fourth'))
              continue
            checked += 1
            if (cell.scrollHeight > cell.clientHeight + 1) clipped += 1
          }
        }
        return { checked, clipped }
      })
      expect(measured.checked).toBeGreaterThan(0)
      expect(measured.clipped).toBe(0)

      // Simulate a missed final scroll sync: the browser moves the viewport,
      // but VXE still renders the previous virtual window.
      const table = grid.locator('.body--wrapper .vxe-table--body')
      await expect(table).toBeInViewport()
      const displaced = await grid.evaluate((root) => {
        const body = root.querySelector<HTMLElement>('.body--wrapper .vxe-table--body-inner-wrapper')
        const handle = root.querySelector<HTMLElement>('.vxe-table--scroll-y-handle')
        const rows = body?.querySelector('table')
        if (!body || !handle || !rows) throw new Error('Missing virtual scroll elements')
        const targets = [body, handle]
        targets.forEach((el) => {
          el.addEventListener('scroll', (event) => event.stopImmediatePropagation(), { capture: true, once: true })
          el.scrollTop = 18000
        })
        return rows.getBoundingClientRect().bottom < body.getBoundingClientRect().top
      })
      expect(displaced).toBe(true)
      await expect(table).toBeInViewport()
      await expect(scrollbar).toHaveJSProperty('scrollTop', 18000)
      await wrap.click()
    } finally {
      await app.unroute(pattern)
    }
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
      const current = page
      page += 1
      const rows = Array.from({ length: current < 2 ? 1001 : 20 }, (_, index) => [
        1700000000000 - current * 1000 - index,
        current < 2 ? 'host' : 'host-with-a-long-name-'.repeat(12),
      ])
      return route.fulfill({ json: { output: [{ records: { schema, rows } }] } })
    })

    try {
      await runTableSql(app, sql)
      const grid = app.locator(`${ACTIVE_RESULT} .query-result-table-container`).last()
      const scrollbar = grid.locator('.vxe-table--scroll-y-handle')
      const more = grid.locator('button.dg-load-more')
      const counter = app.locator(`${ACTIVE_RESULT} .result-row-count`).last()
      const offset = () => scrollbar.evaluate((element) => element.scrollTop)
      const height = () => scrollbar.evaluate((element) => element.scrollHeight)
      const counts = await app.evaluate(() =>
        [1000, 2000, 2020].map((n) => `${n.toLocaleString()} / ${Number(2020).toLocaleString()}`)
      )
      await expect(grid.getByText('host', { exact: true }).first()).toBeVisible()
      await expect(counter).toContainText(counts[0])

      const verifyPage = async (nextPage: number) => {
        await scrollbar.evaluate((element) => {
          element.scrollTop = element.scrollHeight
        })
        await expect(more).toBeEnabled()
        // Both the main and fixed panes must expose the whole last row after the footer opens.
        await expect
          .poll(() =>
            grid.evaluate((el) => {
              const footer = el.querySelector('button.dg-load-more')
              const panes = Array.from(el.querySelectorAll('.vxe-table--body-wrapper'))
              return (
                !!footer &&
                panes.length > 0 &&
                panes.every((pane) => {
                  const row = pane.querySelector('.vxe-body--row:last-child')
                  const { bottom } = pane.getBoundingClientRect()
                  return (
                    !!row &&
                    Math.abs(row.getBoundingClientRect().bottom - bottom) < 1 &&
                    bottom <= footer.getBoundingClientRect().top
                  )
                })
              )
            })
          )
          .toBe(true)
        const before = await offset()
        const beforeHeight = await height()
        expect(before).toBeGreaterThan(0)
        if (nextPage === 2) {
          await more.hover()
          await app.mouse.wheel(0, 120)
        } else {
          await more.click()
        }
        await expect.poll(height).toBeGreaterThan(beforeHeight)
        await expect(more).toBeHidden()
        await expect
          .poll(async () => Math.abs((await offset()) - before), { message: `Scroll position after page ${nextPage}` })
          .toBeLessThanOrEqual(2)
        await expect(counter).toContainText(counts[nextPage - 1])
        expect(page).toBe(nextPage)
      }
      await verifyPage(2)
      await verifyPage(3)
      expect(countRequests).toBe(1)
    } finally {
      await app.unroute(routePattern)
    }
  })

  test('shows the preview limit when paging metadata is unavailable', async ({ app }) => {
    const select = 'SELECT greptime_timestamp FROM e2e_cpu_usage ORDER BY greptime_timestamp ASC'
    const pattern = '**/v1/sql*'
    let sent = ''
    await app.route(pattern, async (route) => {
      const sql = new URLSearchParams(route.request().postData() ?? '').get('sql') ?? ''
      if (sql === 'DESC e2e_cpu_usage') return route.fulfill({ json: { output: [] } })
      if (!sql.startsWith(select)) return route.fallback()
      sent = sql
      const schema = { column_schemas: [{ name: 'greptime_timestamp', data_type: 'TimestampMillisecond' }] }
      const rows = Array.from({ length: 10001 }, (_, i) => [1700000000000 + i])
      return route.fulfill({ json: { output: [{ records: { schema, rows } }] } })
    })
    try {
      await runTableSql(app, select)
      const result = app.locator(ACTIVE_RESULT).last()
      await expect(result.locator('.arco-alert')).toHaveCount(0)
      expect(sent).toMatch(/LIMIT 10001$/)
      const counter = result.locator('.result-row-count')
      await expect(counter).toHaveText('First 10,000 rows')
      await expect(counter).toHaveAttribute('title', /set LIMIT/)
    } finally {
      await app.unroute(pattern)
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
