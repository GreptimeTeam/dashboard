/**
 * Traces Query page on OpenTelemetry-schema spans (`opentelemetry_traces_v2`, existing data).
 *
 * The data is not seeded, so every number comes from `traceFacts()` (measured in global-setup).
 * When the window holds no spans the whole file skips.
 */
import { expect, test } from '../fixtures'
import { TRACES_LOGS_TABLE, TRACES_QUERY, TRACES_TABLE } from '../env'
import { requireTraceFacts } from '../facts'
import { logsUrl, sqlRecords, tracesUrl, visit, waitSql } from '../helpers'

const spansSql = new RegExp(`^\\s*SELECT \\* FROM .*${TRACES_TABLE}`, 'i')

const requireFacts = () => requireTraceFacts(`no spans in ${TRACES_TABLE} for the trace window`)

/** Builder link listing the spans of the measured trace (all of them, not only the root). */
const traceSpansUrl = (id: string) =>
  tracesUrl({
    table: TRACES_TABLE,
    timeQuery: TRACES_QUERY,
    conditions: [{ field: 'trace_id', operator: '=', value: id }],
  })

test.describe('traces query (opentelemetry_traces_v2)', () => {
  test('lists root spans of the window', async ({ explore }) => {
    const facts = requireFacts()
    const response = waitSql(explore, spansSql, 20_000)
    await visit(explore, tracesUrl({ table: TRACES_TABLE, timeQuery: TRACES_QUERY }))
    const { columns, rows } = await sqlRecords(await response)

    expect(columns).toEqual(expect.arrayContaining(['timestamp', 'trace_id', 'span_id', 'parent_span_id', 'span_name']))
    expect(rows).toHaveLength(Math.min(facts.roots, 1001))
    // The probe row is not part of the displayed page.
    await expect(explore.locator('.trace-query-container .results-count')).toContainText(
      `${Math.min(facts.roots, 1000).toLocaleString('en-US')} / ${facts.roots.toLocaleString('en-US')}`
    )
    const parent = columns.indexOf('parent_span_id')
    expect(rows.every((row) => row[parent] === null)).toBe(true)
    await expect(explore.locator('.trace-id-link').first()).toBeVisible()
  })

  test('trace display options change row density and wrapping without log-only controls', async ({ explore }) => {
    requireFacts()
    await visit(explore, tracesUrl({ table: TRACES_TABLE, timeQuery: TRACES_QUERY }))
    const panel = explore.locator('.trace-query-container')
    const options = panel.locator('.table-display-options .arco-checkbox')
    const grid = panel.locator('.trace_table')
    await expect(options).toHaveCount(2)
    const height = () =>
      grid.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--vxe-ui-table-row-height-mini')))
    const initial = await height()
    await options.first().click()
    await expect.poll(height).toBeLessThan(initial)
    await options.last().click()
    await expect(grid).toHaveClass(/data-grid--wrap/)
    await options.last().click()
    await options.first().click()
    await expect.poll(height).toBe(initial)
    await expect(grid).not.toHaveClass(/data-grid--wrap/)
  })

  test('appends builder pages without moving the trace grid', async ({ explore }) => {
    const facts = requireFacts()
    test.skip(facts.roots <= 25, 'requires more than one page of roots')
    await visit(explore, tracesUrl({ table: TRACES_TABLE, timeQuery: TRACES_QUERY, limit: 25 }))
    const panel = explore.locator('.trace-query-container')
    const count = panel.locator('.results-count')
    await expect(count).toContainText(`25 / ${facts.roots.toLocaleString('en-US')}`)
    await expect(panel.locator('.arco-pagination')).toHaveCount(0)
    const scroll = panel.locator('.trace_table .vxe-table--scroll-y-handle')
    await scroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    const more = panel.locator('button.dg-load-more')
    await expect(more).toBeEnabled()
    await expect
      .poll(() => scroll.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
      .toBeLessThanOrEqual(1)
    const before = await scroll.evaluate((el) => el.scrollTop)
    expect(before).toBeGreaterThan(0)
    await more.click()
    await expect(count).toContainText(
      `${Math.min(50, facts.roots).toLocaleString('en-US')} / ${facts.roots.toLocaleString('en-US')}`
    )
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeCloseTo(before, 0)
  })

  test('opens the trace timeline and shows span attributes', async ({ explore }) => {
    const facts = requireFacts()
    await visit(explore, traceSpansUrl(facts.id))
    await explore.locator('.trace-id-link').first().click()

    await expect(explore.locator('.trace-gantt-view .trace-summary')).toContainText(`${facts.spans} spans`)
    await expect(explore.locator('.trace-gantt-view .span-item')).toHaveCount(facts.spans)
    await expect(explore.locator('.arco-drawer:visible').getByText(facts.id).first()).toBeVisible()

    await explore.locator('.trace-gantt-view .span-item').nth(1).click()
    const panel = explore.locator('.span-attributes-panel')
    await expect(panel).toContainText('Span Attributes')
    // The panel header names the span's service, which must be one the trace actually has.
    const header = (await panel.locator('.summary-container').innerText()).replace(/\s+/g, ' ')
    expect(facts.services.some((service) => header.includes(`Service ${service}`))).toBe(true)
    await expect(panel).toContainText(facts.id)
  })

  test('view logs opens the logs of the trace', async ({ explore }) => {
    const facts = requireFacts()
    test.skip(facts.logs === 0, `no ${TRACES_LOGS_TABLE} rows carry the measured trace id`)
    // "View logs" needs a bound logs table, which the Logs Query page establishes.
    const bound = waitSql(explore, new RegExp(`^\\s*SELECT \\* FROM .*${TRACES_LOGS_TABLE}`, 'i'), 30_000)
    await visit(explore, logsUrl({ table: TRACES_LOGS_TABLE, timeQuery: TRACES_QUERY }))
    await bound

    await visit(explore, traceSpansUrl(facts.id))
    await explore.locator('.trace-id-link').first().click()
    await expect(explore.locator('.trace-gantt-view .span-item')).toHaveCount(facts.spans)
    await explore.locator('.trace-gantt-view .span-item').first().click()

    const logsSql = new RegExp(`FROM .*${TRACES_LOGS_TABLE}"? WHERE .*"?trace_id"? = '${facts.id}'`, 'i')
    const response = waitSql(explore, logsSql, 20_000)
    await explore.locator('.panel-view-logs').click()
    expect((await sqlRecords(await response)).rows).toHaveLength(facts.logs)
    await expect(explore.locator('.arco-drawer:visible').getByText(`${facts.logs} logs`)).toBeVisible()
  })
})
