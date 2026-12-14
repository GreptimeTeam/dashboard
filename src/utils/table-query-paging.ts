import {
  parseTable,
  parseTsColumnFromSql,
  removeLimitFromSql,
  updateLimitInSql,
} from '@/views/dashboard/logs/query/until'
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

/** User-authored LIMIT, or null when absent (do not default here). */
export function parseUserLimit(sql: string): number | null {
  const match = /\bLIMIT\s+(\d+)/i.exec(sql)
  if (!match) return null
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

export function parseOrderDirFromSql(sql: string): KeysetOrderDir {
  const match = sql.match(/\bORDER\s+BY\b[\s\S]*?\b(DESC|ASC)\b/i)
  if (match && match[1].toUpperCase() === 'ASC') return 'ASC'
  return 'DESC'
}

export function resolveTsColumnName(
  sql: string,
  columns?: KeysetColumnMeta[],
  preferred?: string | null
): string | null {
  if (preferred) return preferred
  const fromSql = parseTsColumnFromSql(sql)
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
  const userLimit = parseUserLimit(cleaned)
  // Strip LIMIT from the stored base; page size comes from options, else user LIMIT, else default.
  const baseSql = removeLimitFromSql(cleaned)
  const tsColumnName =
    resolveTsColumnName(baseSql, options.columns, options.tsColumnName) || options.fallbackTsColumnName || null
  if (!tsColumnName) {
    return null
  }
  const orderBy = parseOrderDirFromSql(userSql)
  const { pageSize: optionPageSize } = options
  let pageSize = DEFAULT_SCROLL_PAGE_SIZE
  if (optionPageSize && optionPageSize > 0) {
    pageSize = optionPageSize
  } else if (userLimit && userLimit > 0) {
    pageSize = userLimit
  }
  let execSql = replaceOrInsertOrderBy(baseSql, buildKeysetOrderBy(tsColumnName, orderBy))
  execSql = updateLimitInSql(execSql, pageSize)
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
  const base = removeLimitFromSql(meta.baseSql)
  let sql = andWherePredicate(base, buildKeysetPredicate(meta.tsColumnName, cursorRow, pageDirection))
  sql = replaceOrInsertOrderBy(sql, buildKeysetOrderBy(meta.tsColumnName, meta.orderBy))
  return updateLimitInSql(sql, meta.pageSize)
}

/**
 * Exact total for the same filters as `baseSql` (strip ORDER BY / LIMIT).
 * Subquery form keeps freeform SELECT / JOIN / WHERE intact.
 */
export function buildCountSqlFromSelect(sql: string): string {
  const cleaned = removeLimitFromSql(sql.trim().replace(/;+\s*$/, ''))
  const withoutOrder = cleaned.replace(/\bORDER\s+BY\b[\s\S]*$/i, '').trim()
  return `SELECT COUNT(*) FROM (${withoutOrder}) AS _tq_cnt`
}

export { parseTable, DEFAULT_SCROLL_PAGE_SIZE }
