import type { Locator, Page } from '@playwright/test'
import { expect, test, settle } from '../fixtures'
import { ACTIVE_RESULT, metricsUrl, visit, waitProm, runTableSql } from '../helpers'
import { SEED_QUERY, SEED_START } from '../env'
import { expectChartDrawn } from '../oracle'

async function drag(page: Page, target: Locator, start: number, end: number, cancel = false) {
  await expect(target).toBeVisible()
  await target.scrollIntoViewIfNeeded()
  const box = (await target.boundingBox())!
  const y = box.y + box.height * 0.4
  await page.mouse.move(box.x + box.width * start, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * end, y, { steps: 6 })
  if (cancel) await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointercancel')))
  await page.mouse.up()
}

const windowOf = (page: Page) => new URLSearchParams(page.url().split('?')[1]).getAll('timeRange').map(Number)
async function commit(page: Page, gesture: () => Promise<void>, match: string) {
  const response = waitProm(page, match)
  await gesture()
  const res = await response
  expect(res.ok()).toBeTruthy()
  const req = res.request()
  const params = new URLSearchParams(req.postData() || new URL(req.url()).search)
  const range = ['start', 'end'].map((k) => Number(params.get(k)))
  await expect.poll(() => windowOf(page)).toEqual(range)
  await res.finished()
  return range
}

test('Metrics zoom, cancelled pan, pan and double click keep the displayed window in sync', async ({ app }) => {
  const metric = 'e2e_cpu_usage'
  await visit(app, metricsUrl(metric, { step: 60 }))
  const scope = '.metrics-chart .chart-container'
  await expectChartDrawn(app, scope)
  const canvas = app.locator(scope + ' canvas').first()
  const axis = app.locator(scope + ' .chart-xaxis-pan')
  const control = app.locator('.metrics-chart .tab-controls button').first()
  const initial = await control.innerText()
  const zoom = await commit(app, () => drag(app, canvas, 0.25, 0.75), metric)
  const span = zoom[1] - zoom[0]
  expect(span).toBeGreaterThan(1600)
  expect(span).toBeLessThan(2100)
  await expect(control).not.toHaveText(initial)
  const label = await control.innerText()
  const sample = async () => {
    await canvas.hover()
    const tip = app.getByText(/●.*e2e-host-0/).filter({ visible: true })
    await expect(tip).toBeVisible()
    return tip.innerText()
  }
  const before = await sample()
  // The seeded host cycles 10–19 every ten minutes. At step 60 the tooltip
  // minute and its value must agree, even when the dashboard uses local time.
  const minute = before.match(/\d{2}:(\d{2}):\d{2}/)
  expect(minute).toBeTruthy()
  expect(before).toMatch(new RegExp(`e2e-host-0[^●]*: ${10 + (Number(minute![1]) % 10)}\\b`))
  await drag(app, axis, 0.5, 0.6, true)
  await settle(app, 500)
  expect(windowOf(app)).toEqual(zoom)
  expect(await sample()).toBe(before)
  const pan = await commit(app, () => drag(app, axis, 0.5, 0.6), metric)
  expect(pan[0]).toBeLessThan(zoom[0])
  expect(Math.abs(pan[1] - pan[0] - span)).toBeLessThanOrEqual(1)
  await expect(control).not.toHaveText(label)
  const out = await commit(app, () => canvas.dblclick(), metric)
  expect(Math.abs(out[1] - out[0] - 2 * span)).toBeLessThanOrEqual(2)
})

test('Explore metric breakdown applies the selected chart window', async ({ app }) => {
  await visit(app, `/dashboard/explore?signal=metrics&${SEED_QUERY}`)
  const card = app.locator('.metric-catalog-card', { hasText: 'e2e_cpu_usage' })
  const ready = waitProm(app, 'by (instance)')
  await card.getByRole('button', { name: 'Select' }).click()
  await (await ready).finished()
  const canvas = app.locator('.metric-detail canvas:visible').first()
  const range = await commit(app, () => drag(app, canvas, 0.25, 0.75), 'by (instance)')
  expect(range[0]).toBeGreaterThan(SEED_START)
  expect(range[1]).toBeLessThan(SEED_START + 3600)
  await expect(app.locator('.metric-detail')).toContainText('3 values')
})

test('SQL charts keep independent tabs and an empty result does not inherit a chart', async ({ app }) => {
  const active = app.locator(ACTIVE_RESULT).last()
  const switcher = active.locator('.view-switch button')
  const tabs = app.locator('.result-tab-title')
  const sql = (host: number, name: string) =>
    `SELECT greptime_timestamp, greptime_value AS ${name} FROM e2e_cpu_usage WHERE instance = 'e2e-host-${host}' ORDER BY greptime_timestamp LIMIT 60`
  const chart = async (name: string, decade: number) => {
    await expect(active.locator('.chart-toolbar')).toContainText(name)
    const canvas = active.locator('canvas').first()
    await canvas.hover()
    const tip = app.getByText(new RegExp(`●.*${name}: ${decade}[0-9]`)).filter({ visible: true })
    await expect(tip).toBeVisible()
    await expect(tip).not.toContainText(name === 'low_cpu' ? 'high_cpu' : 'low_cpu')
    const url = app.url()
    await drag(app, canvas, 0.3, 0.7)
    expect(app.url()).toBe(url)
    await expect(active.locator('.chart-xaxis-pan')).toHaveCount(0)
  }
  const run = async (host: number, name: string) => {
    await runTableSql(app, sql(host, name))
    await expect(
      active
        .locator('.vxe-body--row')
        .first()
        .getByText(String((host + 1) * 10), { exact: true })
    ).toBeVisible()
    const tab = await tabs.last().innerText()
    await switcher.last().click()
    await chart(name, host + 1)
    return tabs.filter({ hasText: tab })
  }
  const low = await run(0, 'low_cpu')
  const high = await run(2, 'high_cpu')
  await low.click()
  await chart('low_cpu', 1)
  await high.click()
  await chart('high_cpu', 3)
  await runTableSql(app, sql(9, 'empty_cpu'))
  await expect(active.locator('.result-row-count')).toHaveText(/^0\s/)
  await expect(active.locator('canvas')).toHaveCount(0)
  await low.click()
  await chart('low_cpu', 1)
})
