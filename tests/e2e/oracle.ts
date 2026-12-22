/**
 * Oracles: what the assertions are allowed to look at.
 *
 * Rule of thumb for this suite — an assertion may only use:
 *   1. what the user can see (a count the page reports, a cell's text, a chart's ink), and
 *   2. what the database really holds (`dbTotal`), computed independently of the page.
 *
 * The SQL the page sends is a *synchronisation point* (`waitSql`/`waitProm`), not evidence: a
 * refactor of the query builder must not fail these tests, while a page that renders the wrong
 * rows must.
 */
import { expect, type Page } from '@playwright/test'
import { E2E_DB } from './env'
import { queryRows } from './data/sql'

/**
 * Counts reported by a results header. Handles both shapes used in the app:
 *   logs query     "60 / 60 rows"   -> shown / total
 *   drilldown logs "6 rows"      -> total only (shown = total)
 */
export async function resultCounts(page: Page, scope?: string): Promise<{ shown: number; total: number }> {
  const locator = scope ? page.locator(`${scope} .results-count`) : page.locator('.results-count')
  const text = await locator.last().innerText()
  const match = /^(\d+)(?:\s*\/\s*(\d+))?/.exec(text.replace(/,/g, '').trim())
  if (!match) throw new Error(`results-count does not look like a count: ${JSON.stringify(text)}`)
  const shown = Number(match[1])
  return { shown, total: Number(match[2] ?? match[1]) }
}

/** The page must report exactly `total` rows. Polls, because the query resolves after navigation. */
export async function expectPageTotal(page: Page, total: number, scope?: string): Promise<void> {
  await expect
    .poll(() =>
      resultCounts(page, scope)
        .then((counts) => counts.total)
        .catch(() => Number.NaN)
    )
    .toBe(total)
}

/** The page must list exactly `shown` rows (useful when a LIMIT is smaller than the table). */
export async function expectPageShown(page: Page, shown: number, scope?: string): Promise<void> {
  await expect
    .poll(() =>
      resultCounts(page, scope)
        .then((counts) => counts.shown)
        .catch(() => Number.NaN)
    )
    .toBe(shown)
}

/** Rows the database really holds — the oracle the page has to agree with. */
export async function dbTotal(where = 'TRUE', table = 'opentelemetry_logs'): Promise<number> {
  const rows = await queryRows(`SELECT count(*) FROM ${table} WHERE ${where}`, E2E_DB)
  return Number((rows[0] as unknown[])[0])
}

// This is a rendering smoke check. Verify series identity and values separately via the tooltip.
const MIN_INK_RATIO = 0.006

export async function expectChartDrawn(page: Page, scope: string, timeout = 10_000): Promise<void> {
  // Measure both quantities in the same frame. Before mount the area is zero, and
  // a resize may change it while we wait for ECharts to draw.
  await expect
    .poll(
      () =>
        page.locator(`${scope} canvas`).evaluateAll((canvases, ratio) => {
          let area = 0
          let drawn = 0
          for (const canvas of canvases) {
            if (!(canvas instanceof HTMLCanvasElement) || !canvas.width || !canvas.height) continue
            const context = canvas.getContext('2d')
            if (!context) continue
            area += canvas.width * canvas.height
            const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
            for (let index = 3; index < data.length; index += 4) if (data[index] > 0) drawn += 1
          }
          return drawn - Math.max(1000, area * ratio)
        }, MIN_INK_RATIO),
      { timeout, message: `${scope} canvas has no chart content` }
    )
    .toBeGreaterThan(0)
}
