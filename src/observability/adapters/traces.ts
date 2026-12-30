import editorApi from '@/api/editor'
import { processSpanData, type Span } from '@/views/dashboard/traces/utils'
import type { ColumnType } from '@/types/query'
import { buildTraceDetailUnixRange } from '@/utils/trace-detail-time-range'
import type { DrilldownContext } from '../context'
import { filtersToSqlWhere } from '../filters'
import { boundSignalDatabase } from '../signal-database'
import { escapeSqlString, quoteIdent } from '../logs/query-state'
import { buildDefaultTracesFieldMap, type TraceBreakdownAttribute } from '../traces/field-map'
import { attributeContainersOf } from '../traces/attribute-keys'
import { fetchTableAttributeKeys } from '../traces/attribute-sampling'
import { isJsonAttributeContainerName, parseJsonFieldChipKey, sqlJsonGetStringExpr } from '../logs/json-field-keys'
import {
  bucketToUnixSeconds,
  BREAKDOWN_CARD_LIMIT,
  BREAKDOWN_NONE,
  breakdownGroupKey,
  breakdownSeriesIntervalSeconds,
  buildBreakdownSeriesSql,
  buildBreakdownValuesSql,
  buildDurationHeatmapSql,
  buildMatchedTraceIdsSql,
  buildRedTimeseriesSql,
  traceListMetric,
  traceListOrder,
  type TraceListCursor,
  buildTraceIdInPredicate,
  aggregateDurationHeatmapRows,
  sharedBreakdownYAxis,
  volumeIntervalSecondsFromRange,
  type RedMetric,
  type SpanScope,
} from '../traces/red-queries'
import type { HistogramHeatmapData } from '../metrics/prom-chart'

export type { RedMetric, SpanScope }

const ROOT_SPAN_LIMIT = 100

function fieldMap(ctx: DrilldownContext): Record<string, string> {
  const mapped = ctx.semantics.traces.fieldMap.value
  return Object.keys(mapped).length ? mapped : buildDefaultTracesFieldMap()
}

function timeColumn(ctx: DrilldownContext): string {
  return fieldMap(ctx).time || fieldMap(ctx).timestamp || 'timestamp'
}

function parentColumn(ctx: DrilldownContext): string {
  return fieldMap(ctx).parentSpanId || 'parent_span_id'
}

function traceIdColumn(ctx: DrilldownContext): string {
  return fieldMap(ctx).traceId || 'trace_id'
}

function durationColumn(ctx: DrilldownContext): string {
  return fieldMap(ctx).duration || fieldMap(ctx).duration_nano || 'duration_nano'
}

function statusColumn(ctx: DrilldownContext): string {
  return fieldMap(ctx).status || fieldMap(ctx).span_status_code || 'span_status_code'
}

function spanScope(ctx: DrilldownContext): SpanScope {
  return ctx.ui.spanScope.value
}

/**
 * Shared WHERE: time range + label chips + span population.
 * Population follows `ctx.ui.spanScope` (root spans by default) unless `rootOnly` overrides it.
 * `includeFilters: false` drops the label chips — the all-spans trace list applies them to the
 * trace-id lookup instead of to the root rows it finally displays.
 */
export function buildTracesContextWhere(
  ctx: DrilldownContext,
  options?: {
    rootOnly?: boolean
    unixRange?: number[]
    includeFilters?: boolean
    extraEquals?: Array<{ column: string; value: string }>
    extraWhere?: string[]
  }
): string {
  const tableName = ctx.semantics.traces.table.value
  if (!tableName) {
    return ''
  }

  const map = fieldMap(ctx)
  const whereParts: string[] = []
  const unixRange = options?.unixRange ?? ctx.query.unixTimeRange()
  const tsCol = timeColumn(ctx)

  if (unixRange.length === 2) {
    whereParts.push(`${quoteIdent(tsCol)} >= FROM_UNIXTIME(${unixRange[0]})`)
    whereParts.push(`${quoteIdent(tsCol)} <= FROM_UNIXTIME(${unixRange[1]})`)
  }

  if (options?.rootOnly ?? spanScope(ctx) === 'root') {
    whereParts.push(`${quoteIdent(parentColumn(ctx))} IS NULL`)
  }

  if (options?.includeFilters !== false) {
    whereParts.push(
      ...filtersToSqlWhere(ctx.query.filters.value, map, {
        columns: ctx.semantics.traces.columns.value,
        // Trace tables flatten attributes into physical dotted columns. Before the schema
        // bind completes, JSON-chip guessing would misread `resource_attributes.service.name`
        // as a `json_get_string("resource_attributes", …)` path — SQL the server rejects.
        // Skip the chip read; the bind triggers a refresh with the real column list.
        jsonChipWithoutColumns: false,
        // Attribute columns are typed (bigint / boolean / …): literals must render accordingly,
        // e.g. `"x" > 1000000000` and `"flag" = TRUE` instead of quoted strings.
        typeOf: (column) => ctx.semantics.traces.columnTypes.value?.[column],
      })
    )
  }

  options?.extraEquals?.forEach(({ column, value }) => {
    whereParts.push(`${quoteIdent(column)} = '${escapeSqlString(value)}'`)
  })

  options?.extraWhere?.forEach((clause) => {
    if (clause.trim()) {
      whereParts.push(clause)
    }
  })

  return whereParts.join(' AND ')
}

export interface RootSpanRow {
  trace_id: string
  service_name?: string
  span_name?: string
  timestamp?: number | string
  duration_nano?: number
  span_status_code?: string
  [key: string]: unknown
}

/**
 * Canonical alias → physical column. Rows and table columns keep the canonical keys,
 * so readers do not care which column the table actually stores the role in.
 */
function rootSpanSelectColumns(ctx: DrilldownContext): Array<{ alias: string; column: string }> {
  const map = fieldMap(ctx)
  return [
    { alias: 'timestamp', column: timeColumn(ctx) },
    { alias: 'trace_id', column: map.traceId || map.trace_id || 'trace_id' },
    { alias: 'span_id', column: map.spanId || map.span_id || 'span_id' },
    { alias: 'service_name', column: map.service || map.service_name || 'service_name' },
    { alias: 'span_name', column: map.spanName || map.span_name || 'span_name' },
    { alias: 'duration_nano', column: durationColumn(ctx) },
    { alias: 'span_status_code', column: statusColumn(ctx) },
    { alias: 'span_kind', column: map.kind || map.span_kind || 'span_kind' },
  ]
}

/**
 * Default visible canonical columns for the root span list: the 8 role columns that exist
 * in the table schema (or all 8 if the schema has not loaded yet).
 */
export function rootSpanDefaultColumns(ctx: DrilldownContext): string[] {
  const roles = rootSpanSelectColumns(ctx)
  const schemaColumns = ctx.semantics.traces.columns.value
  if (!schemaColumns?.length) {
    return roles.map(({ alias }) => alias)
  }
  const schemaSet = new Set(schemaColumns)
  return roles.filter(({ column }) => schemaSet.has(column)).map(({ alias }) => alias)
}

/**
 * Build the Columns picker list in a deterministic schema-driven order (independent of the
 * last fetched query's column order, so custom column ordering is never collapsed after a
 * refetch). Present canonical role aliases are included before the remaining schema columns
 * so custom fieldMap aliases remain available even before the first list response arrives,
 * and `data_type` is enriched from `fetchedColumns` when available.
 */
export function buildRootSpanPickerColumns(ctx: DrilldownContext, fetchedColumns: readonly ColumnType[]): ColumnType[] {
  const schemaNames = ctx.semantics.traces.columns.value
  if (!schemaNames?.length) {
    return [...fetchedColumns]
  }
  const types = ctx.semantics.traces.columnTypes.value || {}
  const fetchedByName = new Map<string, ColumnType>()
  fetchedColumns.forEach((col) => fetchedByName.set(col.name, col))

  const schemaSet = new Set(schemaNames)
  const seen = new Set<string>()
  const result: ColumnType[] = []

  rootSpanSelectColumns(ctx).forEach(({ alias, column }) => {
    if (!schemaSet.has(column) || seen.has(alias)) {
      return
    }
    seen.add(alias)
    result.push(fetchedByName.get(alias) ?? { name: alias, data_type: types[column] || 'String', title: alias })
  })

  schemaNames.forEach((name) => {
    if (seen.has(name)) {
      return
    }
    seen.add(name)
    result.push(fetchedByName.get(name) ?? { name, data_type: types[name] || 'String', title: name })
  })

  return result
}

/**
 * Build the SELECT projection for `fetchRootSpanList`: only the existing role columns
 * (aliased when the physical name differs), the cursor columns (`rankColumn`, `traceId`),
 * and any requested extra columns present in the schema. Falls back to `*` only when the
 * schema has not loaded yet.
 */
export function buildRootSpanSelectSql(
  ctx: DrilldownContext,
  rankColumn: string,
  extraColumns?: readonly string[]
): string {
  const roles = rootSpanSelectColumns(ctx)
  const schemaColumns = ctx.semantics.traces.columns.value
  if (!schemaColumns?.length) {
    const roleAliases = roles.filter(({ alias, column }) => alias !== column)
    return ['*', ...roleAliases.map(({ alias, column }) => `${quoteIdent(column)} AS ${quoteIdent(alias)}`)].join(', ')
  }

  const schemaSet = new Set(schemaColumns)
  const emitted = new Set<string>()
  const parts: string[] = []

  const addColumn = (column: string, alias = column) => {
    if (!schemaSet.has(column) || emitted.has(alias)) {
      return
    }
    emitted.add(alias)
    parts.push(alias === column ? quoteIdent(column) : `${quoteIdent(column)} AS ${quoteIdent(alias)}`)
  }

  roles.forEach(({ alias, column }) => addColumn(column, alias))
  addColumn(rankColumn)
  addColumn(traceIdColumn(ctx))
  extraColumns?.forEach((column) => addColumn(column))

  return parts.length ? parts.join(', ') : '*'
}

/** True when any requested column is absent from the already-fetched result columns. */
export function hasMissingColumns(requested: readonly string[], fetched: readonly Pick<ColumnType, 'name'>[]): boolean {
  if (!requested.length) {
    return false
  }
  const fetchedSet = new Set(fetched.map((col) => col.name))
  return requested.some((name) => !fetchedSet.has(name))
}

/**
 * Columns that `fetchRootSpanList` will request for the current schema and visible selection,
 * or `null` when the schema has not loaded yet (`SELECT *` fallback).
 */
export function rootSpanRequestedColumns(
  ctx: DrilldownContext,
  extraColumns?: readonly string[]
): Array<Pick<ColumnType, 'name'>> | null {
  const schemaColumns = ctx.semantics.traces.columns.value
  if (!schemaColumns?.length) {
    return null
  }
  const schemaSet = new Set(schemaColumns)
  const seen = new Set<string>()
  const result: Array<Pick<ColumnType, 'name'>> = []

  const add = (name: string) => {
    if (!seen.has(name)) {
      seen.add(name)
      result.push({ name })
    }
  }

  rootSpanDefaultColumns(ctx).forEach(add)
  extraColumns?.forEach((name) => {
    if (schemaSet.has(name)) {
      add(name)
    }
  })

  return result
}

function recordsToObjects(records: {
  schema?: { column_schemas?: Array<{ name: string }> }
  rows?: unknown[][]
}): RootSpanRow[] {
  const schemas = records?.schema?.column_schemas ?? []
  const rows = records?.rows
  if (!Array.isArray(rows) || !schemas.length) {
    return []
  }
  return rows.map((row) => {
    const obj: RootSpanRow = { trace_id: '' }
    schemas.forEach((col, index) => {
      obj[col.name] = row[index]
    })
    return obj
  })
}

export interface RootSpanListResult {
  rows: RootSpanRow[]
  nextPage?: () => Promise<RootSpanListResult>
  /** Only the initial page offers a count, using the same frozen window and filters. */
  fetchTotal?: (signal: AbortSignal) => Promise<string | undefined>
  columns: ColumnType[]
}

function columnsFromRecords(records: {
  schema?: { column_schemas?: Array<{ name: string; data_type?: string }> }
}): ColumnType[] {
  const schemas = records?.schema?.column_schemas ?? []
  return schemas.map((col) => ({
    name: col.name,
    data_type: col.data_type || 'String',
    title: col.name,
  }))
}

/** Capture the query once. Each continuation owns its cursor, including when retried. */
export async function fetchRootSpanList(
  ctx: DrilldownContext,
  options?: { limit?: number; redMetric?: RedMetric; columns?: readonly string[] }
): Promise<RootSpanListResult> {
  const empty: RootSpanListResult = { rows: [], columns: [] }
  const tableName = ctx.semantics.traces.table.value
  if (!tableName) return empty

  const database = boundSignalDatabase(ctx, 'traces')
  const unixRange = ctx.query.unixTimeRange()
  const trace = traceIdColumn(ctx)
  const redMetric = options?.redMetric ?? 'rate'
  const limit = options?.limit ?? ROOT_SPAN_LIMIT
  const { extraWhere, rankColumn } = traceListMetric(redMetric, {
    time: timeColumn(ctx),
    status: statusColumn(ctx),
    duration: durationColumn(ctx),
  })
  const matchByAnySpan =
    spanScope(ctx) === 'all' && (redMetric === 'errors' || (ctx.query.filters.value?.length ?? 0) > 0)
  const matchWhere = matchByAnySpan ? buildTracesContextWhere(ctx, { unixRange, rootOnly: false, extraWhere }) : ''
  const rootWhere = buildTracesContextWhere(ctx, {
    unixRange,
    rootOnly: true,
    includeFilters: !matchByAnySpan,
    extraWhere: matchByAnySpan ? [] : extraWhere,
  })
  const selectCols = buildRootSpanSelectSql(ctx, rankColumn, options?.columns)

  async function read(sql: string) {
    const response = await editorApi.runSQL(sql, database)
    const records = response?.output?.[0]?.records
    if (!records) throw new Error('Missing trace list records')
    return records
  }

  async function fetchTotal(signal: AbortSignal) {
    // Count displayed roots. An ID matching a child span may have no root in this window.
    const table = quoteIdent(tableName)
    const id = quoteIdent(trace)
    const matched = matchWhere
      ? ` AND ${id} IN (SELECT ${id} FROM ${table} WHERE ${matchWhere} AND ${id} IS NOT NULL)`
      : ''
    const sql = `SELECT COUNT(*) FROM ${table} WHERE ${rootWhere}${matched}`
    const response = await editorApi.runSQL(sql, database, { signal, suppressErrorToast: true })
    const counts: unknown[][] = response.output[0]?.records?.rows ?? []
    const count = counts[0]?.[0]
    if (typeof count === 'number' && !Number.isSafeInteger(count)) return undefined
    return /^\d+$/.test(String(count)) ? String(count) : undefined
  }

  async function page(cursor?: TraceListCursor): Promise<RootSpanListResult> {
    const { orderBy, after } = traceListOrder(quoteIdent(rankColumn), quoteIdent(trace), cursor)
    let predicate = after
    let next: TraceListCursor | undefined
    let positions: Map<string, number> | undefined
    if (matchWhere) {
      const matches = await read(
        buildMatchedTraceIdsSql({
          tableName,
          where: matchWhere,
          traceIdColumn: trace,
          rankColumn,
          limit: limit + 1,
          cursor,
        })
      )
      const ranked: unknown[][] = matches.rows
      const ids = ranked.slice(0, limit).map((row) => String(row[0]))
      positions = new Map(ids.map((id, index) => [id, index]))
      predicate = buildTraceIdInPredicate(trace, ids)
      // Missing roots must not shorten the ID page or change its boundary.
      if (ranked.length > limit) {
        const traceId = ids[limit - 1]
        const rank = ranked[limit - 1][1]
        next = { traceId, rank, dataType: matches.schema.column_schemas[1].data_type }
      }
    }
    const records = await read(`SELECT ${selectCols}
FROM ${quoteIdent(tableName)}
WHERE ${rootWhere}${predicate ? ` AND ${predicate}` : ''}
ORDER BY ${orderBy}
LIMIT ${positions ? limit : limit + 1}`)
    const columns = columnsFromRecords(records)
    const rows = recordsToObjects(records)
    if (positions) {
      // A child span may rank differently from the root we display.
      const order = positions
      rows.sort((a, b) => (order.get(a.trace_id) ?? limit) - (order.get(b.trace_id) ?? limit))
    } else if (rows.length > limit) {
      rows.length = limit
      const last = rows[limit - 1]
      const dataType = columns.find((column) => column.name === rankColumn)?.data_type
      if (!dataType) throw new Error('Missing trace rank column')
      next = { traceId: last.trace_id, rank: last[rankColumn], dataType }
    }
    return { rows, columns, nextPage: next ? () => page(next) : undefined }
  }

  try {
    const first = await page()
    if (first.nextPage) first.fetchTotal = fetchTotal
    return first
  } catch (error) {
    console.error('Failed to fetch root span list:', error)
    return empty
  }
}

/** RED timeseries `[unixSec, value]` for Rate / Errors bar panels. */
export async function fetchRedTimeseries(
  ctx: DrilldownContext,
  metric: RedMetric,
  options?: { extraEquals?: Array<{ column: string; value: string }> }
): Promise<Array<[number, number]>> {
  const tableName = ctx.semantics.traces.table.value
  if (!tableName) {
    return []
  }
  const where = buildTracesContextWhere(ctx, { extraEquals: options?.extraEquals })
  if (!where) {
    return []
  }
  const intervalSeconds = volumeIntervalSecondsFromRange(ctx.query.time.value, ctx.query.unixTimeRange())
  const sql = buildRedTimeseriesSql({
    tableName,
    where,
    timeColumn: timeColumn(ctx),
    statusColumn: statusColumn(ctx),
    durationColumn: durationColumn(ctx),
    metric,
    intervalSeconds,
  })
  try {
    const response = await editorApi.runSQL(sql, boundSignalDatabase(ctx, 'traces'))
    const rows = response?.output?.[0]?.records?.rows
    if (!Array.isArray(rows)) {
      return []
    }
    return rows
      .map((row): [number, number] | null => {
        const unix = bucketToUnixSeconds(row?.[0])
        if (unix == null) {
          return null
        }
        const value = Number(row?.[1])
        return [unix, Number.isFinite(value) ? value : 0]
      })
      .filter((point): point is [number, number] => point != null)
  } catch (error) {
    console.error(`Failed to fetch RED timeseries (${metric}):`, error)
    return []
  }
}

/** Duration distribution heatmap (time × duration bucket) for Grafana-aligned Duration panel. */
export async function fetchDurationHeatmap(
  ctx: DrilldownContext,
  options?: { extraEquals?: Array<{ column: string; value: string }> }
): Promise<HistogramHeatmapData | null> {
  const tableName = ctx.semantics.traces.table.value
  if (!tableName) {
    return null
  }
  const where = buildTracesContextWhere(ctx, { extraEquals: options?.extraEquals })
  if (!where) {
    return null
  }
  const intervalSeconds = volumeIntervalSecondsFromRange(ctx.query.time.value, ctx.query.unixTimeRange())
  const sql = buildDurationHeatmapSql({
    tableName,
    where,
    timeColumn: timeColumn(ctx),
    durationColumn: durationColumn(ctx),
    intervalSeconds,
  })
  try {
    const response = await editorApi.runSQL(sql, boundSignalDatabase(ctx, 'traces'))
    const rows = response?.output?.[0]?.records?.rows
    if (!Array.isArray(rows)) {
      return null
    }
    const parsed = rows
      .map((row) => {
        const timeUnix = bucketToUnixSeconds(row?.[0])
        const le = row?.[1] == null ? '' : String(row[1])
        const count = Number(row?.[2])
        if (timeUnix == null || !le || !Number.isFinite(count)) {
          return null
        }
        return { timeUnix, le, count }
      })
      .filter((item): item is { timeUnix: number; le: string; count: number } => item != null)
    const heatmap = aggregateDurationHeatmapRows(parsed)
    if (!heatmap.cells.length) {
      return null
    }
    return heatmap
  } catch (error) {
    console.error('Failed to fetch duration heatmap:', error)
    return null
  }
}

export interface BreakdownAttrValue {
  /** Series map key. Raw value for one column; JSON of parts for several. */
  value: string
  /** One entry per group-by column, same order as the request. */
  parts: string[]
  metricValue: number
}

/** Reads one group tuple. SQL already folds NULL/empty into the BREAKDOWN_NONE group; this is a guard. */
function readGroupParts(row: unknown[] | undefined, offset: number, count: number): string[] {
  const parts: string[] = []
  for (let index = 0; index < count; index += 1) {
    const cell = row?.[offset + index]
    const part = cell == null || cell === '' ? BREAKDOWN_NONE : String(cell)
    parts.push(part)
  }
  return parts
}

/**
 * Group-by SQL for a breakdown dimension.
 *
 * v1 tables carry attributes as physical columns, so the identifier is the answer. v2
 * tables only have JSON2 containers, where the dimension is a chip key and must render as
 * an expression. Returning `undefined` keeps the callers' identifier default.
 */
function traceGroupBySql(ctx: DrilldownContext, column: string): string | undefined {
  const columns = ctx.semantics.traces.columns.value ?? []
  if (columns.includes(column)) {
    return quoteIdent(column)
  }
  const chip = parseJsonFieldChipKey(
    column,
    columns.filter((name) => isJsonAttributeContainerName(name))
  )
  return chip ? sqlJsonGetStringExpr(chip.column, chip.path) : undefined
}

/** Bounded row sample used to learn JSON2 attribute keys (v2 tables only). */
const TRACE_ATTRIBUTE_SAMPLE_LIMIT = 1000

/**
 * Attribute dimensions for the bound trace table.
 *
 * v1 tables have no JSON2 containers, so this returns immediately and discovery keeps
 * reading physical columns. v2 tables have no per-key columns, so the keys are sampled
 * from the newest rows of the table (cached per database + table + span scope).
 */
export async function fetchTraceAttributeKeys(
  ctx: DrilldownContext,
  knownColumns?: readonly string[]
): Promise<TraceBreakdownAttribute[]> {
  const tableName = ctx.semantics.traces.table.value
  if (!tableName) {
    return []
  }
  // Callers that just loaded the table schema pass it in: the bind-populated semantics
  // columns can lag behind the first suggest refresh, which would silently skip sampling.
  const columns = knownColumns?.length ? knownColumns : ctx.semantics.traces.columns.value ?? []
  const containers = attributeContainersOf(columns)
  if (!containers.length) {
    return []
  }

  const attributes = await fetchTableAttributeKeys({
    database: boundSignalDatabase(ctx, 'traces'),
    table: tableName,
    columns,
    parentColumn: parentColumn(ctx),
    timeColumn: timeColumn(ctx),
    limit: TRACE_ATTRIBUTE_SAMPLE_LIMIT,
    // All-spans views must also offer attributes that only child spans carry.
    scope: spanScope(ctx),
  })
  if (!attributes.length) {
    console.warn('Sampled trace attribute keys is empty', { tableName, containers })
  }
  return attributes
}

export interface BreakdownSeriesResult {
  series: Record<string, Array<[number, number]>>
  yAxis: { yMin: number; yMax: number }
}

/** One grouped timeseries for the listed breakdown cards. Cards do not query themselves. */
export async function fetchBreakdownSeries(
  ctx: DrilldownContext,
  metric: RedMetric,
  groupByColumns: string[],
  groups: Array<Pick<BreakdownAttrValue, 'value' | 'parts'>>
): Promise<BreakdownSeriesResult> {
  const empty: BreakdownSeriesResult = { series: {}, yAxis: { yMin: 0, yMax: 1 } }
  const tableName = ctx.semantics.traces.table.value
  const listed = groups.filter((group) => group.parts.length === groupByColumns.length)
  if (!tableName || !groupByColumns.length || !listed.length) {
    return empty
  }
  const where = buildTracesContextWhere(ctx)
  const unixRange = ctx.query.unixTimeRange()
  if (!where || unixRange.length !== 2) {
    return empty
  }
  const intervalSeconds = breakdownSeriesIntervalSeconds(unixRange)
  const sql = buildBreakdownSeriesSql({
    tableName,
    where,
    timeColumn: timeColumn(ctx),
    groupByColumns,
    groupByColumnSql: groupByColumns.map((column) => traceGroupBySql(ctx, column)),
    statusColumn: statusColumn(ctx),
    durationColumn: durationColumn(ctx),
    metric,
    intervalSeconds,
    values: listed.map((group) => group.parts),
  })
  try {
    const response = await editorApi.runSQL(sql, boundSignalDatabase(ctx, 'traces'))
    const rows = response?.output?.[0]?.records?.rows
    if (!Array.isArray(rows)) {
      return empty
    }
    const series: Record<string, Array<[number, number]>> = {}
    rows.forEach((row) => {
      const unix = bucketToUnixSeconds(row?.[0])
      const parts = readGroupParts(row, 1, groupByColumns.length)
      const value = Number(row?.[1 + groupByColumns.length])
      if (unix == null || !Number.isFinite(value)) {
        return
      }
      const key = breakdownGroupKey(parts)
      const points = series[key] ?? []
      points.push([unix, value])
      series[key] = points
    })
    return { series, yAxis: sharedBreakdownYAxis(Object.values(series)) }
  } catch (error) {
    console.error('Failed to fetch traces breakdown series:', error)
    return empty
  }
}

export interface BreakdownAttrValuesResult {
  /** At most {@link BREAKDOWN_CARD_LIMIT} groups, ranked by the current RED aggregate. */
  values: BreakdownAttrValue[]
  /** True when more groups exist than are returned; the UI shows a hint instead of the rest. */
  truncated: boolean
}

/** Top attribute groups ranked by current RED aggregate (Phase B). Fetches one extra row to detect truncation. */
export async function fetchBreakdownAttrValues(
  ctx: DrilldownContext,
  metric: RedMetric,
  groupByColumns: string[]
): Promise<BreakdownAttrValuesResult> {
  const empty: BreakdownAttrValuesResult = { values: [], truncated: false }
  const tableName = ctx.semantics.traces.table.value
  if (!tableName || !groupByColumns.length) {
    return empty
  }
  const where = buildTracesContextWhere(ctx)
  if (!where) {
    return empty
  }
  const sql = buildBreakdownValuesSql({
    tableName,
    where,
    groupByColumns,
    groupByColumnSql: groupByColumns.map((column) => traceGroupBySql(ctx, column)),
    statusColumn: statusColumn(ctx),
    durationColumn: durationColumn(ctx),
    metric,
    limit: BREAKDOWN_CARD_LIMIT + 1,
  })
  try {
    const response = await editorApi.runSQL(sql, boundSignalDatabase(ctx, 'traces'))
    const rows = response?.output?.[0]?.records?.rows
    if (!Array.isArray(rows)) {
      return empty
    }
    const values = rows.map((row): BreakdownAttrValue => {
      const parts = readGroupParts(row, 0, groupByColumns.length)
      const metricValue = Number(row?.[groupByColumns.length])
      return {
        value: breakdownGroupKey(parts),
        parts,
        metricValue: Number.isFinite(metricValue) ? metricValue : 0,
      }
    })
    return {
      values: values.slice(0, BREAKDOWN_CARD_LIMIT),
      truncated: values.length > BREAKDOWN_CARD_LIMIT,
    }
  } catch (error) {
    console.error('Failed to fetch traces breakdown values:', error)
    return empty
  }
}

/** All spans for one trace (Gantt). Prefer ±12h around focusTraceAt; else UI time window. */
export async function fetchTraceSpans(ctx: DrilldownContext, traceId: string): Promise<Span[]> {
  const tableName = ctx.semantics.traces.table.value
  if (!tableName || !traceId.trim()) {
    return []
  }

  const idCol = traceIdColumn(ctx)
  const tsCol = timeColumn(ctx)
  const fromAnchor = buildTraceDetailUnixRange(ctx.ui.focusTraceAt.value)
  const unixRange = fromAnchor ?? ctx.query.unixTimeRange()
  const whereParts = [`${quoteIdent(idCol)} = '${escapeSqlString(traceId.trim())}'`]
  if (unixRange.length === 2) {
    whereParts.push(`${quoteIdent(tsCol)} >= FROM_UNIXTIME(${unixRange[0]})`)
    whereParts.push(`${quoteIdent(tsCol)} <= FROM_UNIXTIME(${unixRange[1]})`)
  }
  const sql = `SELECT *
FROM ${quoteIdent(tableName)}
WHERE ${whereParts.join(' AND ')}
ORDER BY ${quoteIdent(tsCol)} ASC`

  try {
    const response = await editorApi.runSQL(sql, boundSignalDatabase(ctx, 'traces'))
    const records = response?.output?.[0]?.records
    if (!records) {
      return []
    }
    return processSpanData(
      records as {
        schema: { column_schemas: Array<{ name: string; data_type: string }> }
        rows: unknown[][]
      }
    )
  } catch (error) {
    console.error('Failed to fetch trace spans:', error)
    return []
  }
}

/**
 * The service universe is cached in `ctx.session.traceLogs.traceServices`, keyed by
 * database, table, column, time window and limit: resolveServiceTargets re-runs on every
 * table load and the settings modal re-runs it on open — without the cache each pass
 * would repeat the DISTINCT scan. Leaving Explore drops the map; a failed fetch evicts its key.
 */
const TRACE_SERVICES_CACHE_LIMIT = 50

/**
 * Every service seen in the current time window — the routing key universe for
 * trace → logs auto-association, wider than one page of root spans. Results are
 * cached for the session per (database, table, window).
 */
export async function fetchTraceServices(ctx: DrilldownContext, options?: { limit?: number }): Promise<string[]> {
  const tableName = ctx.semantics.traces.table.value
  if (!tableName) {
    return []
  }

  const serviceCol = fieldMap(ctx).service || 'service_name'
  const tsCol = timeColumn(ctx)
  const unixRange = ctx.query.unixTimeRange()
  const windowKey = unixRange.length === 2 ? `${unixRange[0]}-${unixRange[1]}` : 'all'
  const limit = options?.limit ?? 200
  const cacheKey = `${boundSignalDatabase(ctx, 'traces')}\0${tableName}\0${serviceCol}\0${windowKey}\0${limit}`
  const traceServicesCache = ctx.session.traceLogs.traceServices
  const cached = traceServicesCache.get(cacheKey)
  if (cached) {
    return cached
  }
  if (traceServicesCache.size > TRACE_SERVICES_CACHE_LIMIT) {
    traceServicesCache.clear()
  }

  const where =
    unixRange.length === 2
      ? `WHERE ${quoteIdent(tsCol)} >= FROM_UNIXTIME(${unixRange[0]}) AND ${quoteIdent(tsCol)} <= FROM_UNIXTIME(${
          unixRange[1]
        })`
      : ''
  const sql = `SELECT DISTINCT ${quoteIdent(serviceCol)}
FROM ${quoteIdent(tableName)}
${where}
ORDER BY 1
LIMIT ${limit}`

  const request = editorApi
    .runSQL(sql, boundSignalDatabase(ctx, 'traces'))
    .then((response) => {
      const rows = response?.output?.[0]?.records?.rows ?? []
      return rows.map((row) => String(row?.[0] ?? '').trim()).filter(Boolean)
    })
    .catch((error) => {
      console.error('Failed to fetch trace services:', error)
      traceServicesCache.delete(cacheKey)
      return []
    })
  traceServicesCache.set(cacheKey, request)
  return request
}
