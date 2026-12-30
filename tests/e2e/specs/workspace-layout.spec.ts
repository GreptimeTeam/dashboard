import { expect, test } from '../fixtures'
import { visit } from '../helpers'

test('Flow keeps its pager in the viewport across pages and filtering', async ({ app }) => {
  const sqlEndpoint = '**/v1/sql*'
  const rows = Array.from({ length: 21 }, (_, index) => [`layout_${index}`, 'sink', 'source'])
  const schema = {
    column_schemas: ['flow_name', 'sink_table_name', 'source_table_names'].map((name) => ({
      name,
      data_type: 'String',
    })),
  }
  await app.route(sqlEndpoint, (route) => {
    const sql = new URLSearchParams(route.request().postData() || '').get('sql')
    if (!sql?.includes('information_schema.flows')) return route.fallback()
    return route.fulfill({ json: { output: [{ records: { schema, rows } }] } })
  })
  try {
    await visit(app, '/dashboard/flow')
    const pager = app.locator('.flow-table .dg-pager')
    await expect(pager).toBeInViewport({ ratio: 1 })
    const top = await pager.evaluate((el) => el.getBoundingClientRect().top)
    await pager.locator('.arco-pagination-item-next').click()
    await expect(app.getByRole('button', { name: 'layout_20' })).toBeInViewport()
    const search = app.locator('.flow-filter-search input')
    await search.fill('layout_0')
    await expect(app.locator('.flow-name-link')).toHaveText('layout_0')
    await expect(pager).toBeInViewport({ ratio: 1 })
    expect(await pager.evaluate((el) => el.getBoundingClientRect().top)).toBe(top)
    await search.fill('absent')
    await expect(app.locator('.flow-table .dg-empty:visible')).toContainText('No results found')
  } finally {
    await app.unroute(sqlEndpoint)
  }
})

test('log ingestion keeps Write visible and distinguishes hover from selection', async ({ app }) => {
  const originalSize = app.viewportSize()!
  try {
    await app.setViewportSize({ width: 1024, height: 720 })
    await visit(app, '/dashboard/ingest/log-ingestion/input')
    const write = app.locator('.top-bar').getByRole('button', { name: 'Write' })
    await expect(write).toBeInViewport({ ratio: 1 })
    await expect(write).toBeDisabled()
    await app.locator('.cm-content').first().fill('example')
    await expect(write).toBeEnabled()
    const selected = app.locator('.gpt-sidebar-menu .arco-menu-selected')
    const other = app.locator('.gpt-sidebar-menu .arco-menu-item:not(.arco-menu-selected)').first()
    await expect(selected).toHaveText('Input')
    const activeColor = await selected.evaluate((el) => getComputedStyle(el).backgroundColor)
    await other.hover()
    await expect(other).not.toHaveCSS('background-color', activeColor)
  } finally {
    await app.setViewportSize(originalSize)
  }
})

test('Metrics aligns its single-line editor with the sidebar and expands for multiline input', async ({ app }) => {
  const originalSize = app.viewportSize()!
  try {
    await app.setViewportSize({ width: 1024, height: 720 })
    await visit(app, '/dashboard/metrics-query')
    const header = app.locator('.metrics-sidebar .arco-card-header')
    const strip = app.locator('.gpt-query-strip')
    const editor = strip.locator('.cm-content')
    const run = strip.locator('.query-run-button')
    await expect(editor).toBeVisible()
    const height = await header.evaluate((el) => el.getBoundingClientRect().height)
    await expect(strip).toHaveCSS('height', height + 'px')
    await expect(run).toBeInViewport({ ratio: 1 })
    const search = app.locator('.search-metric input')
    const control = app.locator('.gpt-table-sidebar-header__control').filter({ has: search })
    await search.focus()
    await expect(control).not.toHaveCSS('box-shadow', 'none')
    await editor.fill('sum(\n  up\n)')
    await expect.poll(() => strip.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(height)
    await expect(run).toBeInViewport({ ratio: 1 })
    await editor.fill('')
    await expect(strip).toHaveCSS('height', height + 'px')
  } finally {
    await app.setViewportSize(originalSize)
  }
})
