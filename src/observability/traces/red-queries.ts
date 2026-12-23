/**
 * RED timeseries + list semantics for Traces Drilldown (Phase A).
 * Aggregation follows selectedRedMetric; the span population follows {@link SpanScope}
 * (root spans by default, every span on demand — Grafana Traces Drilldown "primary signal").
 */

import { cursorLiteral } from '@/utils/time-keyset'
import { escapeSqlString, quoteIdent } from '../logs/query-state'
import { calculateSparklineIntervalMs } from '../metrics/sparkline-step'

export type RedMetric = 'rate' | 'errors' | 'duration'

export const RED_METRICS: RedMetric[] = ['rate', 'errors', 'duration']

export function isRedMetric(value: unknown): value is RedMetric {
  return typeof value === 'string' && RED_METRICS.includes(value as RedMetric)
}

/**
 * Which spans the RED panels, breakdown and trace list are computed over.
 * `root`: one span per trace (entry request). `all`: every span, so child-span errors,
 * attributes and downstream services become visible.
 */
export type SpanScope = 'root' | 'all'

export const SPAN_SCOPES: SpanScope[] = ['root', 'all']

export const DEFAULT_SPAN_SCOPE: SpanScope = 'root'

export function isSpanScope(value: unknown): value is SpanScope {
  return typeof value === 'string' && SPAN_SCOPES.includes(value as SpanScope)
}

/** OTel / greptime_trace_v1 error status values seen in practice. */
export const TRACE_ERROR_STATUS_VALUES = ['STATUS_CODE_ERROR', 'ERROR', 'error'] as const

const TIMESERIES_LIMIT = 200

/** Grafana traces breakdown `maxDataPoints: 64` — one point budget per card, not a row LIMIT. */
export const BREAKDOWN_SERIES_MAX_POINTS = 64

export function volumeIntervalSecondsFromRange(timeMinutes: number, rangeUnix: number[]): number {
  if (timeMinutes > 0) {
    if (timeMinutes <= 60) return 60
    if (timeMinutes <= 720) return 300
    if (timeMinutes <= 1440) return 900
    return 3600
  }
  if (rangeUnix.length === 2) {
    const start = Number(rangeUnix[0])
    const end = Number(rangeUnix[1])
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      const diffMinutes = (end - start) / 60
      if (diffMinutes <= 60) return 60
      if (diffMinutes <= 720) return 300
      if (diffMinutes <= 1440) return 900
      return 3600
    }
  }
  return 60
}

export function bucketToUnixSeconds(raw: unknown): number | null {
  if (raw == null) {
    return null
  }
  if (typeof raw === 'string' && raw.includes('T')) {
    const ms = Date.parse(raw)
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null
  }
  const num = Number(raw)
  if (!Number.isFinite(num)) {
    return null
  }
  if (num > 1e16) {
    return Math.floor(num / 1e9)
  }
  if (num > 1e13) {
    return Math.floor(num / 1e6)
  }
  if (num > 1e11) {
    return Math.floor(num / 1e3)
  }
  return Math.floor(num)
}

/** SQL predicate for error spans (OR of known status literals). */
export function buildErrorStatusPredicate(statusCol: string): string {
  const quoted = quoteIdent(statusCol)
  const parts = TRACE_ERROR_STATUS_VALUES.map((value) => `${quoted} = '${escapeSqlString(value)}'`)
  return `(${parts.join(' OR ')})`
}

export function buildRedMetricExpr(
  metric: RedMetric,
  columns: { status: string; duration: string },
  intervalSeconds: number
): string {
  switch (metric) {
    case 'errors':
      // Error spans per second (Grafana Errors = error rate).
      return `SUM(CASE WHEN ${buildErrorStatusPredicate(columns.status)} THEN 1 ELSE 0 END) * 1.0 / ${intervalSeconds}`
    case 'duration':
      // Seconds so axis/tooltip use Grafana `s` unit (auto ms / s / min).
      return `AVG(${quoteIdent(columns.duration)}) / 1000000000.0`
    case 'rate':
    default:
      // Spans per second.
      return `COUNT(*) * 1.0 / ${intervalSeconds}`
  }
}

/** Grafana-aligned panel unit id for RED sparkline Y-axis / tooltip. */
export function redMetricPanelUnit(metric: RedMetric): string {
  switch (metric) {
    case 'errors':
      return 'ucum:errors/s'
    case 'duration':
      return 's'
    case 'rate':
    default:
      return 'ucum:spans/s'
  }
}

/**
 * Duration heatmap upper bounds in seconds (Grafana Trace Drilldown–style log buckets).
 * Last bucket is +Inf for everything slower.
 */
export const DURATION_HEATMAP_LE_SECONDS = [
  '0.001',
  '0.005',
  '0.01',
  '0.025',
  '0.05',
  '0.1',
  '0.25',
  '0.5',
  '1',
  '2.5',
  '5',
  '10',
  '+Inf',
] as const

/** Nanosecond thresholds matching DURATION_HEATMAP_LE_SECONDS (excluding +Inf). */
const DURATION_HEATMAP_NS_BOUNDS = [
  1_000_000, // 1ms
  5_000_000,
  10_000_000,
  25_000_000,
  50_000_000,
  100_000_000,
  250_000_000,
  500_000_000,
  1_000_000_000,
  2_500_000_000,
  5_000_000_000,
  10_000_000_000,
] as const

/** CASE expression mapping duration_nano → le string (seconds / +Inf). */
export function buildDurationLeCaseExpr(durationColumn: string): string {
  const col = quoteIdent(durationColumn)
  const branches = DURATION_HEATMAP_NS_BOUNDS.map((ns, index) => {
    const le = DURATION_HEATMAP_LE_SECONDS[index]
    return `WHEN ${col} < ${ns} THEN '${le}'`
  })
  return `CASE
  ${branches.join('\n  ')}
  ELSE '+Inf'
END`
}

export interface BuildDurationHeatmapSqlInput {
  tableName: string
  where: string
  timeColumn: string
  durationColumn: string
  intervalSeconds: number
  limit?: number
}

const HEATMAP_ROWS_LIMIT = 2000

export function buildDurationHeatmapSql(input: BuildDurationHeatmapSqlInput): string {
  const limit = input.limit ?? HEATMAP_ROWS_LIMIT
  const leExpr = buildDurationLeCaseExpr(input.durationColumn)
  return `SELECT
  date_bin('${input.intervalSeconds} seconds', ${quoteIdent(input.timeColumn)}) AS time_bucket,
  ${leExpr} AS le,
  COUNT(*) AS bucket_count
FROM ${quoteIdent(input.tableName)}
WHERE ${input.where}
GROUP BY time_bucket, le
ORDER BY time_bucket ASC
LIMIT ${limit}`
}

export interface DurationHeatmapRow {
  timeUnix: number
  le: string
  count: number
}

/** Dense heatmap grid from SQL rows (counts are already per-bucket, not cumulative). */
export function aggregateDurationHeatmapRows(rows: DurationHeatmapRow[]): {
  times: number[]
  buckets: string[]
  cells: Array<[number, number, number]>
  minValue: number
  maxValue: number
} {
  const buckets = [...DURATION_HEATMAP_LE_SECONDS]
  const bucketIndex = new Map<string, number>(buckets.map((le, index) => [le, index]))
  const timeSet = new Set<number>()
  const cellMap = new Map<string, number>()

  rows.forEach((row) => {
    if (!Number.isFinite(row.timeUnix) || row.count <= 0) {
      return
    }
    if (!bucketIndex.has(row.le)) {
      return
    }
    timeSet.add(row.timeUnix)
    const key = `${row.timeUnix}\0${row.le}`
    cellMap.set(key, (cellMap.get(key) ?? 0) + row.count)
  })

  const times = [...timeSet].sort((a, b) => a - b)
  if (!times.length) {
    return { times: [], buckets, cells: [], minValue: 0, maxValue: 0 }
  }

  let minValue = Number.POSITIVE_INFINITY
  let maxValue = 0
  const cells: Array<[number, number, number]> = []
  times.forEach((timestamp, timeIndex) => {
    buckets.forEach((le, yIndex) => {
      const value = cellMap.get(`${timestamp}\0${le}`)
      if (value === undefined || value <= 0) {
        return
      }
      minValue = Math.min(minValue, value)
      maxValue = Math.max(maxValue, value)
      cells.push([timeIndex, yIndex, value])
    })
  })

  if (!cells.length) {
    return { times, buckets, cells: [], minValue: 0, maxValue: 0 }
  }
  return { times, buckets, cells, minValue, maxValue }
}

/** Grafana Trace Drilldown chart kinds for RED panels. */
export function redMetricChartKind(metric: RedMetric): 'bar' | 'heatmap' {
  return metric === 'duration' ? 'heatmap' : 'bar'
}

/** Rate = muted bars; Errors = red bars (Grafana UI reference). */
export function redMetricBarColor(metric: Exclude<RedMetric, 'duration'>, isDark = false): string {
  if (metric === 'errors') {
    return isDark ? '#F2495C' : '#E02F44'
  }
  // Rate: Grafana-style neutral bar (same family as CountChart).
  return isDark ? '#9ca3af' : '#bdc4cd'
}

export interface BuildRedTimeseriesSqlInput {
  tableName: string
  where: string
  timeColumn: string
  statusColumn: string
  durationColumn: string
  metric: RedMetric
  intervalSeconds: number
  limit?: number
}

export function buildRedTimeseriesSql(input: BuildRedTimeseriesSqlInput): string {
  const metricExpr = buildRedMetricExpr(
    input.metric,
    { status: input.statusColumn, duration: input.durationColumn },
    input.intervalSeconds
  )
  const limit = input.limit ?? TIMESERIES_LIMIT
  return `SELECT
  date_bin('${input.intervalSeconds} seconds', ${quoteIdent(input.timeColumn)}) AS time_bucket,
  ${metricExpr} AS metric_value
FROM ${quoteIdent(input.tableName)}
WHERE ${input.where}
GROUP BY time_bucket
ORDER BY time_bucket ASC
LIMIT ${limit}`
}

/** `trace_id IN (...)` over a literal list; an empty list matches nothing but keeps the result schema. */
export function buildTraceIdInPredicate(traceIdColumn: string, traceIds: readonly string[]): string {
  if (!traceIds.length) {
    return '1 = 0'
  }
  const literals = traceIds.map((id) => `'${escapeSqlString(id)}'`)
  return `${quoteIdent(traceIdColumn)} IN (${literals.join(', ')})`
}

export interface TraceListCursor {
  rank: unknown
  dataType: string
  traceId: string
}

/** Both the direct root query and the grouped ID lookup use this exact descending order. */
export function traceListOrder(rank: string, trace: string, cursor?: TraceListCursor) {
  const orderBy = `${rank} DESC NULLS LAST, ${trace} DESC`
  if (!cursor) return { orderBy, after: '' }
  const tie = `${trace} < ${cursorLiteral('String', cursor.traceId)}`
  if (cursor.rank === null) return { orderBy, after: `(${rank} IS NULL AND ${tie})` }
  const value = cursorLiteral(cursor.dataType, cursor.rank)
  const after = `(${rank} < ${value} OR (${rank} = ${value} AND ${tie}) OR ${rank} IS NULL)`
  return { orderBy, after }
}

/** Apply the cursor after grouping, so older spans of a previous trace cannot match again. */
export function buildMatchedTraceIdsSql(input: {
  tableName: string
  where: string
  traceIdColumn: string
  rankColumn: string
  limit: number
  cursor?: TraceListCursor
}): string {
  const trace = quoteIdent(input.traceIdColumn)
  const rank = `MAX(${quoteIdent(input.rankColumn)})`
  const { orderBy, after } = traceListOrder(rank, trace, input.cursor)
  return `SELECT ${trace} AS trace_id, ${rank} AS rank_value
FROM ${quoteIdent(input.tableName)}
WHERE ${input.where} AND ${trace} IS NOT NULL
GROUP BY ${trace}${after ? `\nHAVING ${after}` : ''}
ORDER BY ${orderBy}
LIMIT ${input.limit}`
}

export function traceListMetric(redMetric: RedMetric, columns: { time: string; status: string; duration: string }) {
  return {
    rankColumn: redMetric === 'duration' ? columns.duration : columns.time,
    extraWhere: redMetric === 'errors' ? [buildErrorStatusPredicate(columns.status)] : [],
  }
}

/** Ranking aggregate over the full window (no per-bin rate). */
export function buildRedRankExpr(metric: RedMetric, columns: { status: string; duration: string }): string {
  switch (metric) {
    case 'errors':
      return `SUM(CASE WHEN ${buildErrorStatusPredicate(columns.status)} THEN 1 ELSE 0 END)`
    case 'duration':
      return `AVG(${quoteIdent(columns.duration)}) / 1000000000.0`
    case 'rate':
    default:
      return 'COUNT(*)'
  }
}

export interface BuildBreakdownValuesSqlInput {
  tableName: string
  where: string
  /** Group-by dimensions, in select order. At least one. */
  groupByColumns: string[]
  /**
   * Ready SQL per dimension (e.g. `json_get_string(...)`).
   * A missing entry falls back to the quoted identifier.
   */
  groupByColumnSql?: readonly (string | undefined)[]
  statusColumn: string
  durationColumn: string
  metric: RedMetric
  limit?: number
}

/** Series map key. A single dimension keeps the raw value; several use JSON so parts stay distinct. */
export function breakdownGroupKey(parts: readonly string[]): string {
  if (parts.length <= 1) {
    return parts[0] ?? ''
  }
  return JSON.stringify(parts)
}

/** Group label for spans that lack a dimension (SQL NULL or empty string). Kept as a real group, not dropped. */
export const BREAKDOWN_NONE = 'none'

/**
 * Each dimension becomes one group key; missing or empty values fold into {@link BREAKDOWN_NONE}.
 * The value is cast to a string first: attribute columns can be numeric / boolean, and comparing them to
 * the `''` literal would otherwise fail ("Cannot cast string '' to value of Int64 type").
 * Casting also makes the series query's tuple match compare string to string.
 */
function resolveGroupExprs(columns: readonly string[], columnSql?: readonly (string | undefined)[]): string[] {
  return columns.map((column, index) => {
    const raw = columnSql?.[index] || quoteIdent(column)
    return `COALESCE(NULLIF(CAST(${raw} AS STRING), ''), '${BREAKDOWN_NONE}')`
  })
}

/** One column keeps the `attr_value` alias the single-dimension queries already use. */
function groupSelectList(exprs: readonly string[]): string {
  if (exprs.length === 1) {
    return `${exprs[0]} AS attr_value`
  }
  return exprs.map((expr, index) => `${expr} AS attr_${index}`).join(',\n  ')
}

function sqlStringLiteral(value: string): string {
  return `'${escapeSqlString(value)}'`
}

/** Single dimension uses `IN`. Several dimensions match each tuple with AND, then OR the tuples. */
function groupMatchPredicate(exprs: readonly string[], groups: readonly (readonly string[])[]): string {
  if (exprs.length === 1) {
    const inList = groups.map((parts) => sqlStringLiteral(parts[0] ?? '')).join(', ')
    return `${exprs[0]} IN (${inList})`
  }
  const clauses = groups.map((parts) => {
    const terms = exprs.map((expr, index) => `${expr} = ${sqlStringLiteral(parts[index] ?? '')}`)
    return `(${terms.join(' AND ')})`
  })
  if (clauses.length === 1) {
    return clauses[0]
  }
  return `(\n    ${clauses.join('\n    OR ')}\n  )`
}

/** Breakdown cards shown per query. Lower-ranked combinations are hidden; the UI notes when that happens. */
export const BREAKDOWN_CARD_LIMIT = 48

/**
 * Bucket width for the grouped breakdown query. Same window for every card,
 * about {@link BREAKDOWN_SERIES_MAX_POINTS} buckets, so one query stays bounded.
 */
export function breakdownSeriesIntervalSeconds(rangeUnix: number[]): number {
  if (rangeUnix.length !== 2 || !(rangeUnix[1] > rangeUnix[0])) {
    return 60
  }
  const rangeMs = (rangeUnix[1] - rangeUnix[0]) * 1000
  const intervalMs = calculateSparklineIntervalMs(rangeMs, { maxDataPoints: BREAKDOWN_SERIES_MAX_POINTS })
  return Math.max(1, Math.floor(intervalMs / 1000))
}

export interface BuildBreakdownSeriesSqlInput {
  tableName: string
  where: string
  timeColumn: string
  /** Group-by dimensions, in select order. At least one. */
  groupByColumns: string[]
  /**
   * Ready SQL per dimension (e.g. `json_get_string(...)`).
   * A missing entry falls back to the quoted identifier.
   */
  groupByColumnSql?: readonly (string | undefined)[]
  statusColumn: string
  durationColumn: string
  metric: RedMetric
  intervalSeconds: number
  /** One inner list per card, aligned with `groupByColumns`. */
  values: string[][]
}

/**
 * One grouped timeseries for the listed breakdown cards (Grafana `by(attr)`).
 * No global LIMIT — the list is already capped, and the step caps buckets per card.
 */
export function buildBreakdownSeriesSql(input: BuildBreakdownSeriesSqlInput): string {
  const metricExpr = buildRedMetricExpr(
    input.metric,
    { status: input.statusColumn, duration: input.durationColumn },
    input.intervalSeconds
  )
  const exprs = resolveGroupExprs(input.groupByColumns, input.groupByColumnSql)
  const groupBy = exprs.join(', ')
  return `SELECT
  date_bin('${input.intervalSeconds} seconds', ${quoteIdent(input.timeColumn)}) AS time_bucket,
  ${groupSelectList(exprs)},
  ${metricExpr} AS metric_value
FROM ${quoteIdent(input.tableName)}
WHERE ${input.where}
  AND ${groupMatchPredicate(exprs, input.values)}
GROUP BY time_bucket, ${groupBy}
ORDER BY ${groupBy}, time_bucket`
}

/** Shared Y extent for non-negative breakdown cards. Zero-only data keeps a 0–1 axis. */
export function sharedBreakdownYAxis(series: Array<Array<[number, number]>>): { yMin: number; yMax: number } {
  const max = series.reduce((peak, points) => {
    const seriesPeak = points.reduce((inner, [, value]) => {
      if (Number.isFinite(value) && value > inner) {
        return value
      }
      return inner
    }, 0)
    return seriesPeak > peak ? seriesPeak : peak
  }, 0)
  return { yMin: 0, yMax: max > 0 ? max : 1 }
}

export function buildBreakdownValuesSql(input: BuildBreakdownValuesSqlInput): string {
  const limit = input.limit ?? BREAKDOWN_CARD_LIMIT
  const rankExpr = buildRedRankExpr(input.metric, {
    status: input.statusColumn,
    duration: input.durationColumn,
  })
  const exprs = resolveGroupExprs(input.groupByColumns, input.groupByColumnSql)
  const groupBy = exprs.join(', ')
  return `SELECT
  ${groupSelectList(exprs)},
  ${rankExpr} AS metric_value
FROM ${quoteIdent(input.tableName)}
WHERE ${input.where}
GROUP BY ${groupBy}
ORDER BY metric_value DESC
LIMIT ${limit}`
}
