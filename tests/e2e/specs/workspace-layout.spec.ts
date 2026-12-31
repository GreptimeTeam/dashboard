import { expect, test } from '../fixtures'
import { ACTIVE_RESULT, metricsUrl, runTableSql, visit, visitCreate } from '../helpers'

test('Flow keeps its pager in the viewport across pages and filtering', async ({ app }) => {
  const sqlEndpoint = '**/v1/sql*'
  const originalSize = app.viewportSize()!
  const rows = Array.from({ length: 700 }, (_, index) => [`layout_${index}`, 'sink', 'source'])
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
    await search.fill('')
    await app.setViewportSize({ width: 820, height: 640 })
    await pager.locator('.arco-pagination-item-next').click()
    await expect(pager.locator('.arco-pagination-jumper-input')).toBeInViewport({ ratio: 1 })
    await expect(pager.locator('.arco-pagination-total')).toBeInViewport({ ratio: 1 })
    await search.fill('absent')
    await expect(app.locator('.flow-table .dg-empty:visible')).toContainText('No results found')
  } finally {
    await app.unroute(sqlEndpoint)
    await app.setViewportSize(originalSize)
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

test('Metrics chart controls wrap as whole controls in a narrow workspace', async ({ app }) => {
  const originalSize = app.viewportSize()!
  try {
    await app.setViewportSize({ width: 1024, height: 720 })
    await visit(app, metricsUrl('e2e_http_requests_total'))
    await expect(app.locator('.metrics-result-toolbar .result-count')).toContainText('2 series')
    const title = app.locator('.metrics-chart .section-title')
    await expect.poll(() => title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    const layout = await title.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const label = el.querySelector('.arco-checkbox-label')!.getBoundingClientRect()
      const controls = [...el.querySelectorAll('.arco-checkbox, .arco-radio-button')].map((node) => {
        const rect = node.getBoundingClientRect()
        return { left: rect.left, right: rect.right }
      })
      return {
        overflow: Math.max(...controls.map((control) => control.right)) - box.right,
        labelHeight: label.height,
      }
    })
    expect(layout.labelHeight).toBeLessThan(30)
    expect(layout.overflow).toBeLessThanOrEqual(0)
    await expect.poll(() => title.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(60)
  } finally {
    await app.setViewportSize(originalSize)
  }
})

test('resource sidebar shows the full database name on the title text line', async ({ app }) => {
  await visit(app, '/dashboard/query')
  const header = app.locator('.gpt-table-sidebar-header')
  const value = header.locator('.arco-select-view-value')
  await expect.poll(() => value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  const insets = await app.evaluate(() => {
    const textStart = (el: Element) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getBoundingClientRect().left
    }
    const label = document.querySelector('.gpt-table-sidebar-header__label')!
    return {
      title: textStart(document.querySelector('.gpt-sidebar-header-card .arco-card-header-title')!),
      label: textStart(label),
    }
  })
  expect(Math.abs(insets.label - insets.title)).toBeLessThan(0.5)

  const meta = header.locator('.gpt-table-sidebar-header__meta')
  const originalCount = (await meta.textContent())?.trim() ?? ''
  expect(await header.evaluate((el) => parseFloat(getComputedStyle(el).gridTemplateColumns))).toBeGreaterThanOrEqual(92)
  await meta.evaluate((el) => {
    el.firstElementChild!.textContent = '12345 tables'
  })
  await expect.poll(() => meta.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await header.evaluate((el) => parseFloat(getComputedStyle(el).gridTemplateColumns))).toBeGreaterThanOrEqual(92)
  await meta.evaluate((el, text) => {
    el.firstElementChild!.textContent = text
  }, originalCount)
})

test('fixed workspace siders use their border, not an overlay shadow', async ({ app }) => {
  await visit(app, '/dashboard/query')
  await expect(app.locator('.app-layout .main-sider')).toHaveCSS('box-shadow', 'none')
  await visit(app, '/dashboard/logs-pipelines')
  const siders = app.locator('.logs-pipelines-layout .arco-layout-sider')
  expect(await siders.count()).toBeGreaterThan(1)
  await expect
    .poll(() => siders.evaluateAll((els) => els.map((el) => getComputedStyle(el).boxShadow)))
    .toEqual(['none', 'none'])
})

test('Explore database selector responds at the bottom of its sidebar control', async ({ app }) => {
  await visit(app, '/dashboard/explore?signal=metrics')
  const control = app
    .locator('.gpt-table-sidebar-header__control')
    .filter({ has: app.locator('.signal-database-select') })
  await expect(control).toHaveCSS('height', '30px')
  await control.click({ position: { x: 20, y: 29 } })
  await expect(control.locator('input')).toBeFocused()
  await app.keyboard.press('Escape')
})

test('Logs toolbar checkboxes include the space above and below their text', async ({ app }) => {
  await visit(app, '/dashboard/logs-query')
  const boxes = app.locator('.gpt-toolbar-checkbox, .table-display-options .arco-checkbox')
  await expect(boxes.filter({ hasText: 'Live' })).toBeVisible()
  await expect(boxes.filter({ hasText: 'Compact rows' })).toBeVisible()
  for (const box of await boxes.all()) {
    await expect(box).toHaveCSS('height', '26px')
    await expect(box.locator('.arco-checkbox-icon')).toHaveCSS('height', '14px')
  }
})

test('Flow aligns compact filters and regular drawer fields', async ({ app }) => {
  await visit(app, '/dashboard/flow')
  const filters = app.locator('.flow-filter-controls')
  for (const field of [filters.locator('.arco-input-wrapper'), filters.locator('.arco-select-view').first()]) {
    await expect(field).toHaveCSS('height', '26px')
    await expect(field).toHaveCSS('padding-left', '8px')
  }
  await app.getByRole('button', { name: 'New Flow' }).click()
  const drawer = app.locator('.query-layout .arco-drawer')
  try {
    for (const field of [drawer.locator('.arco-input-wrapper').first(), drawer.locator('.arco-select-view').first()]) {
      await expect(field).toHaveCSS('height', '32px')
      await expect(field).toHaveCSS('padding-left', '12px')
    }
    await expect(drawer.locator('.arco-input').first()).toHaveCSS('font-size', '14px')
  } finally {
    await drawer.getByRole('button', { name: 'Cancel' }).click()
  }
})

test('Settings keeps Host and Save reachable on short screens', async ({ app }) => {
  const originalSize = app.viewportSize()!
  const drawer = app.locator('.settings-drawer .arco-drawer')
  try {
    await app.setViewportSize({ width: 840, height: 540 })
    await visit(app, '/dashboard/flow?settings=1')
    const username = drawer.locator('.arco-input').nth(1)
    const originalUsername = await username.inputValue()
    await username.fill('example')
    await expect(drawer).toBeInViewport({ ratio: 1 })
    await expect(drawer.locator('.arco-input').first()).toBeInViewport({ ratio: 1 })
    const save = drawer.locator('.save button')
    await save.scrollIntoViewIfNeeded()
    await expect(save).toBeInViewport({ ratio: 1 })
    await username.fill(originalUsername)
  } finally {
    await app.keyboard.press('Escape')
    await app.setViewportSize(originalSize)
  }
})

test('Pipeline table form aligns both fields and separates the editor from its actions', async ({ app }) => {
  await visit(app, '/dashboard/logs-pipelines')
  await app.getByText('Create Table from Pipeline', { exact: true }).click()
  const modal = app.locator('.arco-modal:visible')
  await expect(modal).toBeInViewport({ ratio: 1 })
  await expect(modal.locator('.arco-form-item-label')).toHaveCount(2)
  await expect(modal.locator('.arco-modal-body')).toHaveCSS('padding-top', '16px')
  await expect(modal.locator('.arco-modal-footer .arco-btn-primary')).toBeInViewport()
  const spacing = () =>
    modal.evaluate((el) => {
      const rect = (selector: string) => el.querySelector(selector)!.getBoundingClientRect()
      const editor = rect('.gpt-code-editor-frame')
      const [cancel, create] = Array.from(el.querySelectorAll('.arco-modal-footer button'), (btn) =>
        btn.getBoundingClientRect()
      )
      return {
        left: rect('.arco-input-wrapper').left - editor.left,
        right: rect('.table-name-row button').right - editor.right,
        contentGap: cancel.top - editor.bottom,
        buttonGap: create.left - cancel.right,
      }
    })
  await expect.poll(spacing).toEqual({ left: 0, right: 0, contentGap: 24, buttonGap: 8 })
  await modal.getByRole('button', { name: 'Cancel' }).click()
})

test('Pipeline modal keeps its header and actions visible while the body scrolls', async ({ app }) => {
  const originalSize = app.viewportSize()!
  try {
    await app.setViewportSize({ width: 840, height: 540 })
    await visit(app, '/dashboard/logs-pipelines')
    await app.getByText('Create Table from Pipeline', { exact: true }).click()
    const modal = app.locator('.arco-modal:visible')
    await expect(modal).toBeInViewport({ ratio: 1 })
    const body = modal.locator('.arco-modal-body')
    await body.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await expect(modal.locator('.arco-modal-header')).toBeInViewport({ ratio: 1 })
    await expect(modal.locator('.arco-modal-footer')).toBeInViewport({ ratio: 1 })
    const close = modal.locator('.arco-modal-close-btn')
    await close.click({ trial: true })
    const box = (await close.boundingBox())!
    await app.mouse.click(box.x + box.width / 2 + 11, box.y + box.height / 2 + 11)
    await expect(modal).toBeHidden()
  } finally {
    await app.setViewportSize(originalSize)
  }
})

test('Flow drawer fits the workspace when navigation is expanded', async ({ app }) => {
  const originalSize = app.viewportSize()!
  try {
    await app.setViewportSize({ width: 1024, height: 720 })
    await visit(app, '/dashboard/flow')
    await app.getByRole('button', { name: 'New Flow' }).click()
    const drawer = app.locator('.query-layout .arco-drawer')
    await expect(drawer).toBeInViewport({ ratio: 1 })
    await expect(drawer.locator('.arco-drawer-footer .arco-btn-primary')).toBeInViewport({ ratio: 1 })
    await app.setViewportSize({ width: 1440, height: 900 })
    await expect(drawer).toHaveCSS('width', '900px')
    await drawer.getByRole('button', { name: 'Cancel' }).click()
  } finally {
    await app.setViewportSize(originalSize)
  }
})

test('single-select and dropdown selections keep their tint while browsing other options', async ({ app }) => {
  await visit(app, '/dashboard/query')
  const selectedColor = await app
    .locator('.navbar-menu .arco-menu-selected')
    .evaluate((el) => getComputedStyle(el).backgroundColor)
  await app.locator('.query-type-select').click()
  const selected = app.locator('.arco-select-option-selected:visible')
  const other = app.locator('.arco-select-option:not(.arco-select-option-selected):visible').first()
  await other.hover()
  await expect(selected).toHaveCSS('background-color', selectedColor)
  await expect(other).not.toHaveCSS('background-color', selectedColor)
  await selected.hover()
  await selected.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
  await expect(selected).toHaveCSS('background-color', selectedColor)
  await app.keyboard.press('Escape')

  await visit(app, '/dashboard/metrics-query?tab=graph')
  const step = app.locator('.step-selector-trigger')
  await step.click()
  const options = app.locator('.arco-dropdown-option:visible')
  await options.getByText('1m', { exact: true }).click()
  await step.click()
  await options.first().hover()
  const current = options.filter({ hasText: /^1m$/ })
  await expect(current).toHaveCSS('background-color', selectedColor)
  await expect(current).toHaveCSS('font-weight', '600')
  await current.hover()
  await expect(current).toHaveCSS('background-color', selectedColor)
  await step.click()
})

for (const route of ['logs-query', 'traces']) {
  test(`${route} marks only the applied time option, even when browsing custom dates`, async ({ app }) => {
    await visit(app, '/dashboard/' + route)
    const toolbar = app.locator('.toolbar')
    const menu = app.locator('.relative-time-dropdown:visible')
    await toolbar.getByRole('button', { name: /Last 10 minutes/ }).click()
    await menu.getByText('Any time', { exact: true }).click()
    await toolbar.getByRole('button', { name: /Any time/ }).click()
    const selected = menu.locator('.selected')
    await expect(selected).toHaveText(['Any time'])
    const custom = menu.getByText('Custom', { exact: true })
    await custom.click()
    await expect(app.locator('.arco-picker-footer:visible')).toBeVisible()
    await expect(selected).toHaveText(['Any time'])
    await menu.locator('.arco-dropdown-option').last().hover()
    const activeColor = await selected.evaluate((el) => getComputedStyle(el).backgroundColor)
    await expect(menu.locator('.arco-dropdown-option').last()).not.toHaveCSS('background-color', activeColor)
    await toolbar.getByRole('button', { name: /Any time/ }).click()
  })
}

test('Custom time range stays reachable after resizing a query workspace', async ({ app }) => {
  const originalSize = app.viewportSize()
  if (!originalSize) throw new Error('Expected a resizable viewport')
  try {
    await visit(app, '/dashboard/logs-query')
    await app
      .locator('.toolbar')
      .getByRole('button', { name: /Last 10 minutes/ })
      .click()
    const popup = app.locator('.time-select-viewport:visible')
    const custom = popup.getByText('Custom', { exact: true })
    await app.setViewportSize({ width: 840, height: 480 })
    await expect(popup).toBeInViewport({ ratio: 1 })
    await custom.click()
    const confirmButton = popup.locator('.arco-picker-footer button').last()
    const checkConfirm = async () => {
      await expect(popup).toBeInViewport({ ratio: 1 })
      await confirmButton.scrollIntoViewIfNeeded()
      await expect(confirmButton).toBeInViewport({ ratio: 1 })
      await confirmButton.click({ trial: true })
    }
    await checkConfirm()
    await app.setViewportSize({ width: 640, height: 480 })
    await checkConfirm()
  } finally {
    await app.mouse.click(5, 5)
    await app.setViewportSize(originalSize)
  }
})

test('Table Query preserves field names on hover and wraps result actions in narrow panes', async ({ app }) => {
  const originalSize = app.viewportSize()!
  const tree = app.locator('.table-tree-container')
  const handle = app.locator('.table-query-container > .arco-resizebox .arco-resizebox-trigger-vertical').first()
  const resizeSidebar = async (width: number) => {
    const box = (await handle.boundingBox())!
    const delta = width - (await tree.evaluate((el) => el.clientWidth))
    await app.mouse.move(box.x, box.y + 50)
    await app.mouse.down()
    await app.mouse.move(box.x + delta, box.y + 50, { steps: 5 })
    await app.mouse.up()
  }
  await app.setViewportSize({ width: 1440, height: 900 })
  await runTableSql(app, 'SELECT 1 AS value')
  const actions = app.locator('.editor-toolbar .query-select .arco-btn-only-icon')
  await expect(actions).toHaveCount(3)
  for (const action of await actions.all()) {
    await expect(action).toHaveCSS('width', '32px')
    await expect(action).toHaveCSS('height', '32px')
    await expect(action.locator('svg')).toHaveCSS('width', '16px')
  }
  const originalWidth = await tree.evaluate((el) => el.clientWidth)
  try {
    await tree.locator('[data-table="e2e_cpu_usage"]').click()
    const field = tree.locator('.columns').filter({ hasText: 'greptime_timestamp' })
    const row = field.locator('..')
    for (const width of [390, 228]) {
      await resizeSidebar(width)
      await field.hover()
      await expect(row.locator('.menu-button')).toBeVisible()
      await expect(row.locator('.data-type')).toBeVisible({ visible: width === 390 })
      await expect.poll(() => field.evaluate((el) => el.clientWidth >= el.scrollWidth)).toBe(true)
    }
    await app.setViewportSize({ width: 840, height: 720 })
    const bar = app.locator(ACTIVE_RESULT + ' .result-toolbar')
    await expect(bar.locator('.arco-checkbox-label').last()).toBeInViewport({ ratio: 1 })
    await expect.poll(() => bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  } finally {
    await app.setViewportSize(originalSize)
    await resizeSidebar(originalWidth)
  }
})

test('row details stay inside the query workspace on resize', async ({ app }) => {
  const originalSize = app.viewportSize()!
  try {
    await app.setViewportSize({ width: 960, height: 600 })
    await runTableSql(app, 'SELECT CAST(1700000000000 AS TIMESTAMP(3)) AS ts, 42 AS value')
    await app.locator('.query-result-table-container .ts-cell-detail-link:visible').last().click()
    const drawer = app.locator('.table-query-container .arco-drawer:visible')
    await expect(drawer).toBeInViewport({ ratio: 1 })
    await expect(drawer.locator('.log-detail-nav')).toBeInViewport({ ratio: 1 })
    await app.setViewportSize({ width: 1440, height: 900 })
    await expect(drawer).toHaveCSS('width', '800px')
    await app.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  } finally {
    await app.setViewportSize(originalSize)
  }
})

test('InfluxDB input and upload expose the same dismissible help drawer', async ({ app }) => {
  for (const mode of ['input', 'upload']) {
    await visit(app, '/dashboard/ingest/influxdb-line-protocol/' + mode)
    const help = app.getByRole('button', { name: 'About InfluxDB Line Protocol' })
    await help.click()
    const drawer = app.locator('.ingest .arco-drawer')
    await expect(drawer).toBeInViewport({ ratio: 1 })
    await expect(drawer.locator('.markdown-container')).toContainText('InfluxDB')
    await expect(help).toHaveAttribute('aria-expanded', 'true')
    await drawer.locator('.arco-drawer-close-btn').click()
    await expect(drawer).toBeHidden()
    await expect(help).toHaveAttribute('aria-expanded', 'false')
  }
})

test('Flow distinguishes pending and failed requests from an empty result', async ({ app }) => {
  const sqlEndpoint = '**/v1/sql*'
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await app.route(sqlEndpoint, async (route) => {
    const sql = new URLSearchParams(route.request().postData() || '').get('sql')
    if (!sql?.includes('information_schema.flows')) return route.fallback()
    await pending
    await route.fulfill({ json: { code: 500, error: 'Flow metadata unavailable' } })
  })
  try {
    await visit(app, '/dashboard/flow')
    const grid = app.locator('.flow-table')
    await expect(grid).toHaveAttribute('aria-busy', 'true')
    await expect(grid.locator('.dg-loading .arco-spin')).toBeVisible()
    await expect(grid.locator('.dg-empty')).toBeHidden()
    release()
    await expect(grid).toHaveAttribute('aria-busy', 'false')
    await expect(grid.getByRole('alert')).toContainText('Flow metadata unavailable')
    await expect(grid.locator('.vxe-header--column:visible')).toHaveCount(0)
    await expect(grid.locator('.arco-empty')).toBeHidden()
    await expect(app.locator('.flow-filter-toolbar .result-count')).toBeHidden()
  } finally {
    release()
    await app.unroute(sqlEndpoint)
  }
})

test('Traces only displays headers and a count for the returned schema', async ({ app }) => {
  await visit(app, '/dashboard/traces')
  const panel = app.locator('.trace-query-container')
  const grid = panel.locator('.trace_table')
  const headers = grid.locator('.vxe-header--column:visible')
  const empty = grid.locator('.dg-empty:visible')
  await expect(empty).toContainText('Run a query to see results here')
  await expect(headers).toHaveCount(0)
  await expect(panel.locator('.results-count')).toBeHidden()

  await panel.getByText('Code', { exact: true }).click()
  const editor = panel.locator('.cm-content')
  await editor.fill("SELECT 'api' AS service_name WHERE 1 = 0")
  await panel.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(empty).toContainText('No data')
  await expect(panel.locator('.results-count')).toContainText('0 / 0 rows')
  await expect(headers).toHaveText(['service_name'])

  await editor.fill('SELECT NOW() AS "timestamp"')
  await panel.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(headers.first()).toContainText('timestamp')
  await expect(grid.locator('.vxe-body--row').first()).toBeVisible()
})

test('Logs keeps the empty message readable in a short results pane', async ({ app }) => {
  const originalSize = app.viewportSize()!
  try {
    await app.setViewportSize({ width: 820, height: 640 })
    await visit(app, '/dashboard/logs-query')
    const empty = app.locator('#log-table-container .dg-empty:visible')
    await expect(empty).toContainText('Run a query to see results here')
    await expect(app.locator('.logs-query-container .results-count')).toBeHidden()
    await expect(empty.locator('.arco-empty-description')).toBeInViewport({ ratio: 1 })
    await app.setViewportSize({ width: 1440, height: 900 })
    await expect(empty.locator('.result-icon')).toBeInViewport({ ratio: 1 })
  } finally {
    await app.setViewportSize(originalSize)
  }
})

test('workspace editors wrap long tokens beside their line numbers', async ({ app }) => {
  const originalSize = app.viewportSize()!
  try {
    await app.setViewportSize({ width: 1024, height: 720 })
    for (const [route, selector] of [
      ['query', '.query-editor-surface'],
      ['ingest/log-ingestion/input', '.card-editor'],
      ['logs-pipelines', '.pipeline-side-editor'],
    ]) {
      if (route === 'logs-pipelines') {
        await visitCreate(app, '/dashboard/logs-pipelines')
        await expect(app.locator('.pipeline-editor .cm-editor')).toHaveCSS('border-radius', '0px')
      } else {
        await visit(app, '/dashboard/' + route)
      }
      const editor = app.locator(selector + ' .cm-editor').first()
      const content = editor.locator('.cm-content')
      await content.fill('x'.repeat(240) + '\nsecond')
      await expect(editor.locator('.cm-line').nth(1)).toHaveText('second')
      await expect.poll(() => editor.locator('.cm-scroller').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await expect
        .poll(() =>
          editor
            .locator('.cm-line')
            .first()
            .evaluate((el) => el.clientHeight)
        )
        .toBeGreaterThan(22)
      await content.fill('')
    }
  } finally {
    await app.setViewportSize(originalSize)
  }
})

test('Metrics aligns all label values and keeps row actions available', async ({ app }) => {
  const labels = '**/api/v1/labels*'
  const values = '**/api/v1/label/service_instance_id/values*'
  const hosts = ['d8f57386-96fc-48bb-9abc-364e8a7ee749', 'host-"2"\\east', 'long-host-name-'.repeat(6)]
  await app.route(labels, (route) =>
    route.fulfill({ json: { status: 'success', data: ['__name__', 'service_instance_id'] } })
  )
  await app.route(values, (route) => route.fulfill({ json: { status: 'success', data: hosts } }))
  try {
    await visit(app, '/dashboard/metrics-query')
    const tree = app.locator('.metrics-tree')
    await tree.locator('.tree-data').first().click()
    const label = tree.locator('.data-title[title="service_instance_id"]')
    const metric = await tree.locator('.data-title').first().getAttribute('title')
    const editor = app.locator('.cm-content:visible').first()
    const labelRow = tree.locator('.tree-data').filter({ hasText: /^service_instance_id$/ })
    await labelRow.hover()
    await labelRow.getByTitle('Insert').click()
    await expect(editor).toHaveText(`${metric}{service_instance_id!=""}`)
    await label.click()
    const leaves = tree.locator('.arco-tree-node-is-leaf .tree-data')
    await expect(leaves.locator('.data-title')).toHaveText(hosts)
    await leaves.first().click()
    await leaves.last().hover()
    await expect(leaves.last().getByTitle('Insert')).toBeVisible()
    await expect(leaves.last().getByTitle('Copy')).toBeVisible()
    const left = await label.evaluate((el) => el.getBoundingClientRect().left)
    expect(
      await leaves.locator('.data-title').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left))
    ).toEqual(hosts.map(() => left))
    for (const index of [0, 1]) {
      const leaf = leaves.nth(index)
      await leaf.hover()
      await leaf.getByTitle('Insert').click()
      await expect(editor).toHaveText(`${metric}{service_instance_id=${JSON.stringify(hosts[index])}}`)
    }
    await label.click()
    await expect(leaves).toHaveCount(0)
  } finally {
    await app.unroute(labels)
    await app.unroute(values)
  }
})
