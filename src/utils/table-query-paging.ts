import { parseTable, parseTsColumnFromSql } from '@/views/dashboard/logs/query/until'
import {
  andWherePredicate,
  buildKeysetOrderBy,
  buildKeysetPredicate,
  DEFAULT_SCROLL_PAGE_SIZE,
  replaceOrInsertOrderBy,
  type KeysetColumnMeta,
  type KeysetOrderDir,
  type KeysetPageDirection,
} from '@/utils/time-keyset'
import { maskSqlLiterals, topLevelSql } from '@/utils/sql-top-level'

const IDENT = String.raw`(?:"(?:[^"]|"")*"|[A-Za-z_][\w$]*)`
const ORDER_COLUMN_RE = new RegExp(String.raw`^(?:${IDENT}\s*\.\s*)*(${IDENT})$`)
const TOP_LEVEL_LIMIT_RE = /\bLIMIT\s+\d+\b/i
const TOP_LEVEL_LIMIT_VALUE_RE = /\bLIMIT\s+(\d+)\b/i

const unquoteIdentifier = (identifier: string) =>
  identifier.startsWith('"') ? identifier.slice(1, -1).replace(/""/g, '"') : identifier

const findTopLevelLimit = (sql: string) => TOP_LEVEL_LIMIT_RE.exec(topLevelSql(sql))

function stripTopLevelLimit(sql: string): string {
  const flat = topLevelSql(sql)
  const match = TOP_LEVEL_LIMIT_RE.exec(flat)
  if (!match) return sql.trim()
  return `${sql.slice(0, match.index)}${sql.slice(match.index + match[0].length)}`.trim()
}

function setTopLevelLimit(sql: string, limit: number): string {
  const flat = topLevelSql(sql)
  const match = TOP_LEVEL_LIMIT_RE.exec(flat)
  if (match) {
    return `${sql.slice(0, match.index)}LIMIT ${limit}${sql.slice(match.index + match[0].length)}`.trim()
  }
  return `${sql.trim()} LIMIT ${limit}`
}

/** User-authored LIMIT, or null when absent (do not default here). */
export function parseUserLimit(sql: string): number | null {
  const flat = topLevelSql(sql)
  const match = TOP_LEVEL_LIMIT_VALUE_RE.exec(flat)
  if (!match) return null
  if (/^\s*,/.test(flat.slice(match.index + match[0].length))) return null
  const n = Number(match[1])
  return n > 0 ? n : null
}

export type ScrollPagingMeta = {
  scrollPaging: true
  baseSql: string
  tsColumnName: string
  orderBy: KeysetOrderDir
  pageSize: number
  hasMore: boolean
  loadingMore?: boolean
}

type OrderByInfo = { present: boolean; column: string | null; direction: KeysetOrderDir }

function extractOrderByInfo(sql: string): OrderByInfo {
  const flat = topLevelSql(sql)
  const orderMatch = /\bORDER\s+BY\b/i.exec(flat)
  if (!orderMatch) {
    return { present: false, column: null, direction: 'DESC' }
  }

  const start = orderMatch.index + orderMatch[0].length
  let end = flat.length
  const comma = flat.indexOf(',', start)
  if (comma >= 0) end = Math.min(end, comma)
  const tailClause = /\b(?:LIMIT|OFFSET)\b/i.exec(flat.slice(start))
  if (tailClause) end = Math.min(end, start + tailClause.index)

  const flatSegment = flat.slice(start, end)
  const directionMatch = /\b(ASC|DESC)\b/i.exec(flatSegment)
  const nullsMatch = /\bNULLS\b/i.exec(flatSegment)
  const columnEnd = Math.min(directionMatch?.index ?? flatSegment.length, nullsMatch?.index ?? flatSegment.length)
  const columnText = sql.slice(start, start + columnEnd).trim()
  const columnMatch = ORDER_COLUMN_RE.exec(columnText)
  const direction = directionMatch ? (directionMatch[1].toUpperCase() as KeysetOrderDir) : 'ASC'

  return {
    present: true,
    column: columnMatch ? unquoteIdentifier(columnMatch[1]) : null,
    direction,
  }
}

export function resolveTsColumnName(
  sql: string,
  columns?: KeysetColumnMeta[],
  preferred?: string | null
): string | null {
  if (preferred) return preferred
  // ORDER BY alone is not proof the column is a timestamp; only time bounds qualify here.
  const fromSql = parseTsColumnFromSql(sql, { includeOrderBy: false })
  if (fromSql) return fromSql
  if (columns?.length) {
    const tags = columns.filter((col) => (col.semantic_type || col.iconType || '').toUpperCase() === 'TIMESTAMP')
    if (tags[0]?.name) return tags[0].name
    const byType = columns.find((col) => /timestamp/i.test(String((col as { data_type?: string }).data_type || '')))
    if (byType?.name) return byType.name
  }
  return null
}

/**
 * Only plain row-returning selects can be keyset-paged on a time column.
 * Aggregates / grouping / joins / set operations / subqueries / DML must run as-is.
 */
export function isScrollPagingCandidate(sql: string): boolean {
  const statement = maskSqlLiterals(sql).trimStart()
  if (!/^SELECT\b/i.test(statement)) return false

  const flat = topLevelSql(sql)
  if (/\b(?:DISTINCT|GROUP\s+BY|HAVING|UNION|OVER|JOIN|INTO|FOR\s+UPDATE)\b/i.test(flat)) return false
  if (/\bFROM\s*\(/i.test(flat)) return false
  if (/\bOFFSET\b/i.test(flat)) return false
  if (/\bLIMIT\s+\d+\s*,/i.test(flat)) return false
  if (
    /\b(?:count|sum|avg|min|max|stddev|stddev_pop|stddev_samp|variance|var_pop|var_samp|approx_distinct|approx_percentile_cont|percentile_cont|percentile_disc|median|array_agg|string_agg|first_value|last_value|lag|lead|rank|dense_rank|row_number|ntile)\s*\(/i.test(
      flat
    )
  ) {
    return false
  }

  const fromMatch = /\bFROM\b/i.exec(flat)
  if (!fromMatch) return false
  const afterFrom = flat.slice(fromMatch.index + fromMatch[0].length)
  const clause = /\b(?:WHERE|ORDER\s+BY|LIMIT|GROUP\s+BY|HAVING)\b/i.exec(afterFrom)
  const fromClause = clause ? afterFrom.slice(0, clause.index) : afterFrom
  return !fromClause.includes(',')
}

/**
 * Shape freeform SQL for the first scroll page: time-only ORDER BY + page LIMIT.
 * Returns null when time keyset is not viable (caller should run SQL as-is).
 */
export function shapeScrollPagingSql(
  userSql: string,
  options: {
    pageSize?: number
    columns?: KeysetColumnMeta[]
    tsColumnName?: string | null
    /** Optional sidebar / catalog fallback when SQL has no parseable ts. */
    fallbackTsColumnName?: string | null
  } = {}
): { execSql: string; meta: Omit<ScrollPagingMeta, 'hasMore' | 'loadingMore'> } | null {
  const cleaned = userSql.trim().replace(/;+\s*$/, '')
  if (!isScrollPagingCandidate(cleaned)) return null

  const userLimit = parseUserLimit(cleaned)
  // Strip LIMIT from the stored base; page size comes from options, else user LIMIT, else default.
  const baseSql = stripTopLevelLimit(cleaned)
  const orderInfo = extractOrderByInfo(cleaned)
  let tsColumnName =
    resolveTsColumnName(baseSql, options.columns, options.tsColumnName) || options.fallbackTsColumnName || null
  // Without schema metadata, a simple ORDER BY column is the best available
  // keyset column: paging still follows the user's sort direction.
  if (!tsColumnName && orderInfo.present && orderInfo.column) {
    tsColumnName = orderInfo.column
  }
  if (!tsColumnName) {
    return null
  }
  if (orderInfo.present) {
    if (!orderInfo.column || orderInfo.column.toLowerCase() !== tsColumnName.toLowerCase()) {
      return null
    }
  }
  const orderBy = orderInfo.present ? orderInfo.direction : 'DESC'

  const { pageSize: optionPageSize } = options
  let pageSize = DEFAULT_SCROLL_PAGE_SIZE
  if (optionPageSize && optionPageSize > 0) {
    pageSize = optionPageSize
  } else if (userLimit && userLimit > 0) {
    pageSize = userLimit
  }
  let execSql = replaceOrInsertOrderBy(baseSql, buildKeysetOrderBy(tsColumnName, orderBy))
  execSql = setTopLevelLimit(execSql, pageSize)
  return {
    execSql,
    meta: {
      scrollPaging: true,
      baseSql,
      tsColumnName,
      orderBy,
      pageSize,
    },
  }
}

/** Build the next-page SQL from stored base + cursor row (time-only exclusive keyset). */
export function buildScrollPagingLoadMoreSql(
  meta: Pick<ScrollPagingMeta, 'baseSql' | 'tsColumnName' | 'orderBy' | 'pageSize'>,
  cursorRow: Record<string, unknown>
): string {
  const pageDirection: KeysetPageDirection = meta.orderBy === 'ASC' ? 'newer' : 'older'
  // Clause order must stay: SELECT … WHERE … ORDER BY … LIMIT …
  // (never append WHERE after ORDER BY — breaks when baseSql has newlines).
  const base = stripTopLevelLimit(meta.baseSql)
  let sql = andWherePredicate(base, buildKeysetPredicate(meta.tsColumnName, cursorRow, pageDirection))
  sql = replaceOrInsertOrderBy(sql, buildKeysetOrderBy(meta.tsColumnName, meta.orderBy))
  return setTopLevelLimit(sql, meta.pageSize)
}

/**
 * Exact total for the same filters as `baseSql` (strip ORDER BY / LIMIT).
 * Subquery form keeps freeform SELECT / JOIN / WHERE intact.
 */
export function buildCountSqlFromSelect(sql: string): string {
  const cleaned = sql.trim().replace(/;+\s*$/, '')
  let base = cleaned
  const orderMatch = /\bORDER\s+BY\b/i.exec(topLevelSql(base))
  if (orderMatch) base = base.slice(0, orderMatch.index).trimEnd()
  const limitMatch = findTopLevelLimit(base)
  if (limitMatch) base = base.slice(0, limitMatch.index).trimEnd()
  return `SELECT COUNT(*) FROM (${base}) AS _tq_cnt`
}

export { parseTable, DEFAULT_SCROLL_PAGE_SIZE }
