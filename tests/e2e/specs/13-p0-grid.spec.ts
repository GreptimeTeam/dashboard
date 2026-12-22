import { test, expect } from '../fixtures'
import { E2E_DB, SEED_START, utcTimestamp } from '../env'
import { ACTIVE_RESULT, logsUrl, tracesUrl, queryUrl, visit } from '../helpers'
import { runSql } from '../data/sql'

const table = 'e2e_grid_p0'
const payload = (i: number) => `value-${i}-${'0123456789'.repeat(70)}`
const fields = Array.from({ length: 10 }, (_, i) => `field_${i}`)
test.beforeAll(async () => {
  await runSql(
    `CREATE TABLE IF NOT EXISTS ${E2E_DB}.${table} ("timestamp" TIMESTAMP TIME INDEX, trace_id STRING, span_id STRING, parent_span_id STRING, service_name STRING, span_name STRING, duration_ns INT64, ${fields
      .map((f) => f + ' STRING')
      .join(',')}, "message" STRING, PRIMARY KEY(trace_id,span_id))`
  )
  const rows = Array.from(
    { length: 80 },
    (_, i) =>
      `('${utcTimestamp(SEED_START + i)}','trace-${i}','span-${i}',NULL,'grid','read',1000000,${fields
        .map((f) => `'${f}-${i}'`)
        .join(',')},'${payload(i)}')`
  )
  await runSql(`INSERT INTO ${E2E_DB}.${table} VALUES ${rows.join(',')}`)
})

test('query scrolls the timestamp with wrapped rows and pins it again when wrap is off', async ({ app }) => {
  await visit(app, queryUrl(`SELECT * FROM ${table} ORDER BY "timestamp" DESC LIMIT 80`))
  const result = app.locator(ACTIVE_RESULT).last()
  const wrap = result.locator('.table-display-options .arco-checkbox').last()
  const grid = result.locator('.data-grid')
  const pinned = grid.locator('.vxe-table--fixed-left-wrapper .timestamp-cell').first()
  await expect(pinned).toBeInViewport()
  await wrap.click()
  await expect(pinned).toHaveCount(0)
  const timestamp = grid.locator('.body--wrapper .timestamp-cell').first()
  await expect(timestamp).toBeInViewport()
  await grid.locator('.vxe-table--scroll-x-handle').evaluate((el) => {
    el.scrollLeft = el.scrollWidth
  })
  await expect(timestamp).not.toBeInViewport()
  await wrap.click()
  await expect(pinned).toBeInViewport()
})

for (const kind of ['query', 'logs', 'traces'] as const) {
  const urlFor = (filtered: boolean) => {
    const conditions = filtered ? [{ field: 'trace_id', operator: '=', value: 'trace-79' }] : []
    if (kind === 'logs') return logsUrl({ table, conditions })
    if (kind === 'traces') return tracesUrl({ table, conditions })
    const where = filtered ? " WHERE trace_id = 'trace-79'" : ''
    return queryUrl(`SELECT * FROM ${table}${where} ORDER BY "timestamp" DESC LIMIT 80`)
  }

  test(`${kind} opens row details from the time index and switches formats from the header`, async ({ app }) => {
    await visit(app, urlFor(false))
    const pane = app.locator('.vxe-table--fixed-left-wrapper:visible').last()
    const cell = pane.locator('.ts-cell-detail-link').first()
    const header = pane.locator('.dg-ts-th').first()
    const initial = await cell.innerText()
    await cell.click()
    const drawer = app.locator('.arco-drawer:visible').filter({ has: app.locator('.log-detail-drawer-title') })
    await expect(drawer).toContainText('trace-79')
    await expect(drawer).toHaveCSS('border-left-width', '1px')
    const pageRoot = app.locator(
      kind === 'query' ? '.table-query-container' : kind === 'logs' ? '.logs-query-container' : '.trace-query-container'
    )
    const pageHeight = await pageRoot.evaluate((el) => el.clientHeight)
    await expect.poll(() => drawer.evaluate((el) => el.offsetHeight)).toBe(pageHeight)
    await app.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(cell).toHaveText(initial)
    await header.click()
    await expect(cell).not.toHaveText(initial)
    await header.click()
    await expect(cell).toHaveText(initial)
  })

  test(`${kind} keeps pinned rows aligned and copies the scrolled cell before filtering`, async ({ app }) => {
    await visit(app, urlFor(false))
    const grid = app
      .locator(
        kind === 'query'
          ? `${ACTIVE_RESULT} .data-grid`
          : kind === 'logs'
          ? '#log-table-container .data-grid'
          : '.trace_table'
      )
      .last()
    await expect(grid.getByText('trace-79', { exact: true }).first()).toBeVisible()
    // Distinct clipboard expectations prevent a previous page's copy from passing here.
    const index = ['query', 'logs', 'traces'].indexOf(kind)
    // Horizontal virtualisation unmounts span_id. Capture its row before scrolling right.
    const source = grid
      .getByText('span-' + index, { exact: true })
      .first()
      .locator('xpath=ancestor::tr')
    let rowId = ''
    for (const dir of ['y', 'x']) {
      const scroll = grid.locator(`.vxe-table--scroll-${dir}-handle`)
      await scroll.evaluate((el, d) => {
        if (d === 'y') el.scrollTop = el.scrollHeight
        else el.scrollLeft = el.scrollWidth
      }, dir)
      await expect
        .poll(() => scroll.evaluate((el, d) => (d === 'y' ? el.scrollTop : el.scrollLeft), dir))
        .toBeGreaterThan(0)
      if (dir === 'y') {
        await expect(source).toBeInViewport()
        rowId = (await source.getAttribute('rowid'))!
        expect(rowId).toBeTruthy()
      }
    }
    const value = payload(index)
    const cell = grid.getByText(value, { exact: true }).first()
    await expect(cell).toBeInViewport()
    const pinned = grid.locator('.vxe-table--fixed-left-wrapper .vxe-body--row').nth(-1 - index)
    await expect(pinned).toBeInViewport()
    const row = cell.locator('xpath=ancestor::tr')
    await expect(row).toHaveAttribute('rowid', rowId)
    await expect(pinned).toHaveAttribute('rowid', rowId)
    expect(Math.abs((await pinned.boundingBox())!.y - (await row.boundingBox())!.y)).toBeLessThan(1)
    await cell.hover()
    await expect(app.locator('.dg-cell-detail__content:visible')).toHaveText(value)
    await app.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(app.url()).origin })
    try {
      await cell.click()
      await expect(grid.locator('.dg-cell-focused').first()).toContainText(value)
      await app.keyboard.press('ControlOrMeta+c')
      await expect.poll(() => app.evaluate(() => navigator.clipboard.readText())).toBe(value)
    } finally {
      await app.context().clearPermissions()
    }
    await visit(app, urlFor(true))
    await expect(grid.getByText('trace-79', { exact: true }).first()).toBeVisible()
    await expect(grid.getByText('trace-78', { exact: true })).toHaveCount(0)
    await expect(grid.locator('.dg-cell-focused')).toHaveCount(0)
    await expect(app.locator('.dg-cell-detail__content:visible')).toHaveCount(0)
  })
}
