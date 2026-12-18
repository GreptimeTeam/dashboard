import { formatInDashboardTz } from './timezone'

const ONE_SECOND_MS = 1000
const ONE_MINUTE_MS = 60 * 1000
const ONE_HOUR_MS = 60 * 60 * 1000
const ONE_DAY_MS = 24 * 60 * 60 * 1000

/**
 * uPlot / Grafana default time-axis increments (ms).
 * @see https://github.com/leeoniya/uPlot/blob/master/docs/README.md
 */
export const TIME_AXIS_INCRS_MS = [
  1,
  2,
  5,
  10,
  20,
  50,
  100,
  200,
  500,
  ONE_SECOND_MS,
  5 * ONE_SECOND_MS,
  10 * ONE_SECOND_MS,
  15 * ONE_SECOND_MS,
  30 * ONE_SECOND_MS,
  ONE_MINUTE_MS,
  5 * ONE_MINUTE_MS,
  10 * ONE_MINUTE_MS,
  15 * ONE_MINUTE_MS,
  30 * ONE_MINUTE_MS,
  ONE_HOUR_MS,
  2 * ONE_HOUR_MS,
  3 * ONE_HOUR_MS,
  4 * ONE_HOUR_MS,
  6 * ONE_HOUR_MS,
  8 * ONE_HOUR_MS,
  12 * ONE_HOUR_MS,
  ONE_DAY_MS,
  2 * ONE_DAY_MS,
  3 * ONE_DAY_MS,
  5 * ONE_DAY_MS,
  7 * ONE_DAY_MS,
  10 * ONE_DAY_MS,
  15 * ONE_DAY_MS,
  30 * ONE_DAY_MS,
  60 * ONE_DAY_MS,
  90 * ONE_DAY_MS,
  180 * ONE_DAY_MS,
  365 * ONE_DAY_MS,
] as const

/** Grafana `X_TICK_SPACING_NORMAL` — baseline min CSS px between x ticks. */
export const TIME_AXIS_MIN_TICK_SPACE_PX = 40

/** Grafana `X_TICK_VALUE_GAP` — gap after measured label width. */
export const TIME_AXIS_TICK_VALUE_GAP_PX = 18

/** Typical sparkline plot width after y-axis (4-col card). */
export const SPARKLINE_AXIS_PLOT_WIDTH_PX = 280

/**
 * Min CSS px between y-axis value labels (Grafana uPlot-style spacing).
 * Catalog cards keep a fixed splitNumber; main chart derives from plot height.
 */
export const Y_AXIS_MIN_TICK_SPACE_PX = 28

/** Catalog timeseries default — not height-derived (compact cards). */
export const CATALOG_Y_AXIS_SPLIT_NUMBER = 3

/**
 * ECharts `splitNumber` from plot height: more room → denser y labels.
 * Caps at 10; floor at 2.
 */
export function calculateYAxisSplitNumber(plotHeightPx: number): number {
  const height = Math.max(1, plotHeightPx)
  const maxLabels = Math.max(2, Math.floor(height / Y_AXIS_MIN_TICK_SPACE_PX))
  return Math.min(10, Math.max(2, maxLabels - 1))
}

export interface TimeAxisTicks {
  intervalMs: number
  ticks: number[]
}

function estimateLabelWidthPx(intervalMs: number, spanMs: number): number {
  // Approx CSS px at ~10px axis font for the formats we emit.
  if (intervalMs < ONE_SECOND_MS) {
    return 64
  }
  if (intervalMs <= ONE_MINUTE_MS) {
    return 48
  }
  if (spanMs > ONE_DAY_MS) {
    return spanMs > ONE_DAY_MS * 7 ? 36 : 68
  }
  return 24 // HH:mm
}

/**
 * Grafana x-axis min tick spacing:
 * max(40, labelWidth + 18), derived from plot width → max tick count.
 * @see grafana-ui UPlotAxisBuilder.calculateSpace
 */
export function calculateTimeAxisMinSpacePx(rangeMs: number, plotWidthPx: number): number {
  const width = Math.max(1, plotWidthPx)
  const provisionalMaxTicks = Math.max(2, width / TIME_AXIS_MIN_TICK_SPACE_PX)
  const provisionalIncr = rangeMs / provisionalMaxTicks
  const labelWidth = estimateLabelWidthPx(provisionalIncr, rangeMs)
  return Math.max(TIME_AXIS_MIN_TICK_SPACE_PX, labelWidth + TIME_AXIS_TICK_VALUE_GAP_PX)
}

/**
 * Smallest nice increment with pixel spacing ≥ minSpace (uPlot getIncrSpace).
 * `incr >= minSpace * range / plotWidth`
 */
export function pickTimeAxisIntervalMs(rangeMs: number, plotWidthPx: number, minSpacePx?: number): number {
  if (rangeMs <= 0) {
    return ONE_MINUTE_MS
  }

  const width = Math.max(1, plotWidthPx)
  const space = minSpacePx ?? calculateTimeAxisMinSpacePx(rangeMs, width)
  const rawMs = (space * rangeMs) / width
  const match = TIME_AXIS_INCRS_MS.find((incr) => incr >= rawMs)
  return match ?? TIME_AXIS_INCRS_MS[TIME_AXIS_INCRS_MS.length - 1]
}

/**
 * Ticks on a fixed phase grid (`phaseMs + k * intervalMs`) that fall in `[fromMs, toMs)`.
 * Used while panning so existing labels keep absolute times and slide with the axis
 * (Grafana x-axis drag), instead of regenerating from the new window start.
 */
export function generateAlignedTimeAxisTicks(
  fromMs: number,
  toMs: number,
  intervalMs: number,
  phaseMs: number
): number[] {
  if (!Number.isFinite(toMs - fromMs) || !(toMs > fromMs) || !(intervalMs > 0) || !Number.isFinite(phaseMs)) {
    return []
  }

  let k = Math.ceil((fromMs - phaseMs) / intervalMs)
  let tick = phaseMs + k * intervalMs
  // Float safety: back up one step if we landed slightly below fromMs.
  if (tick < fromMs - 1e-6) {
    k += 1
    tick = phaseMs + k * intervalMs
  }

  const ticks: number[] = []
  while (tick < toMs) {
    if (tick >= fromMs) {
      ticks.push(tick)
    }
    k += 1
    tick = phaseMs + k * intervalMs
  }
  return ticks
}

/** Tick timestamps from range start, stepping by `intervalMs`. Drops the end tick to avoid clipping. */
export function generateTimeAxisTicks(startMs: number, endMs: number, intervalMs: number): number[] {
  return generateAlignedTimeAxisTicks(startMs, endMs, intervalMs, startMs)
}

// The Y axis already marks the left edge. ECharts insets a time axis by
// half a bar, so a grid line at the first timestamp can look like a second axis.
// Keep the label and use the same spacing rule during pan and after release.
export function timeGridTicks(ticks: number[], startMs: number, intervalMs: number) {
  return ticks.length && ticks[0] - startMs < intervalMs / 3 ? ticks.slice(1) : ticks
}

export function calculateTimeAxisTicks(
  startMs: number,
  endMs: number,
  plotWidthPx: number = SPARKLINE_AXIS_PLOT_WIDTH_PX,
  phaseMs = startMs
): TimeAxisTicks {
  const rangeMs = Math.max(0, endMs - startMs)
  const intervalMs = pickTimeAxisIntervalMs(rangeMs, plotWidthPx)
  const ticks = generateAlignedTimeAxisTicks(startMs, endMs, intervalMs, phaseMs)
  return { intervalMs, ticks }
}

// Use the same absolute band ranks at rest and while panning, including negative ranks.
export function mapTimeTicksToCategoryIndexes(ticksMs: number[], firstMs: number, stepMs: number) {
  const labels = new Map<number, number>()
  if (!(stepMs > 0)) return labels
  ticksMs.forEach((tick) => {
    const rank = Math.round((tick - firstMs) / stepMs)
    if (!labels.has(rank)) labels.set(rank, tick)
  })
  return labels
}

/**
 * Grafana `formatTime` — format depends on found tick increment (+ range for day-scale).
 * @see grafana-ui UPlotAxisBuilder.formatTime
 */
export default function formatTimeAxisLabel(timestampMs: number, spanMs: number, tickIntervalMs?: number): string {
  const incr = tickIntervalMs ?? Math.max(spanMs / 6, ONE_MINUTE_MS)

  if (incr < ONE_SECOND_MS) {
    return formatInDashboardTz(timestampMs, 'HH:mm:ss.SSS')
  }
  if (incr <= ONE_MINUTE_MS) {
    return formatInDashboardTz(timestampMs, 'HH:mm:ss')
  }
  if (spanMs <= ONE_DAY_MS) {
    return formatInDashboardTz(timestampMs, 'HH:mm')
  }
  if (incr <= ONE_DAY_MS) {
    return formatInDashboardTz(timestampMs, 'MM-DD HH:mm')
  }
  if (spanMs < 365 * ONE_DAY_MS) {
    return formatInDashboardTz(timestampMs, 'MM-DD')
  }
  return formatInDashboardTz(timestampMs, 'YYYY-MM')
}
