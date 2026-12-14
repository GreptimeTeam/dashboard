import { compareColumnTime } from './log-keyset-window'
import { topLevelSql } from './sql-top-level'

export type KeysetOrderDir = 'DESC' | 'ASC'
/** older = page toward smaller keys under DESC; newer = opposite. */
export type KeysetPageDirection = 'older' | 'newer'

export type KeysetColumnMeta = {
  name: string
  semantic_type?: string
  /** Sidebar iconType (TAG / TIMESTAMP / FIELD) when schema rows use that shape. */
  iconType?: string
}

export function quoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`
}

/** SQL literal: bare digits, otherwise single-quoted (escaped). */
export function toSqlLiteral(value: unknown): string {
  if (value === null || value === undefined) {
    return 'NULL'
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false'
  }
  const text = String(value)
  if (/^\d+(\.\d+)?$/.test(text)) {
    return text
  }
  return `'${text.replace(/'/g, "''")}'`
}

export function buildKeysetOrderBy(tsColumn: string, direction: KeysetOrderDir = 'DESC'): string {
  const dir = direction === 'ASC' ? 'ASC' : 'DESC'
  return `ORDER BY ${quoteIdent(tsColumn)} ${dir}`
}

function compareTsValue(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === null || a === undefined) return -1
  if (b === null || b === undefined) return 1
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b
  }
  const as = String(a)
  const bs = String(b)
  if (/^\d+$/.test(as) && /^\d+$/.test(bs)) {
    return compareColumnTime(as, bs)
  }
  if (as === bs) return 0
  return as < bs ? -1 : 1
}

/** Compare on time column only. Negative ⇒ a < b. */
export function compareKeysetTuple(a: Record<string, unknown>, b: Record<string, unknown>, tsColumn: string): number {
  const ta = a[tsColumn]
  const tb = b[tsColumn]
  if (ta !== null && ta !== undefined && tb !== null && tb !== undefined) {
    const tc = compareColumnTime(ta as number | string, tb as number | string)
    if (Number.isFinite(tc) && tc !== 0) {
      return tc
    }
    if (!Number.isFinite(tc)) {
      return compareTsValue(ta, tb)
    }
  }
  return compareTsValue(ta, tb)
}

/**
 * Exclusive time-only keyset WHERE fragment (no leading WHERE/AND).
 * older (DESC paging): ts < cursor; newer: ts > cursor.
 */
export function buildKeysetPredicate(
  tsColumn: string,
  cursor: Record<string, unknown>,
  pageDirection: KeysetPageDirection
): string {
  const lt = pageDirection === 'older' ? '<' : '>'
  return `${quoteIdent(tsColumn)} ${lt} ${toSqlLiteral(cursor[tsColumn])}`
}

/** True when `row` is strictly beyond `cursor` in the page direction (exclusive). */
export function isRowBeyondCursor(
  row: Record<string, unknown>,
  cursor: Record<string, unknown>,
  tsColumn: string,
  pageDirection: KeysetPageDirection
): boolean {
  const cmp = compareKeysetTuple(row, cursor, tsColumn)
  return pageDirection === 'older' ? cmp < 0 : cmp > 0
}

/** Index of the first top-level trailing clause (GROUP BY / ORDER BY / LIMIT / …), or length. */
export function findSqlTrailingClauseIndex(sql: string): number {
  const match = /\b(GROUP\s+BY|ORDER\s+BY|LIMIT|UNION|HAVING)\b/i.exec(topLevelSql(sql))
  return match?.index ?? sql.length
}

/**
 * Insert or AND a predicate before ORDER BY / LIMIT / GROUP BY / end.
 * Clause matching ignores strings, comments and nested subqueries.
 */
export function andWherePredicate(sql: string, predicate: string): string {
  if (!predicate.trim()) return sql
  const trimmed = sql.trim().replace(/;+\s*$/, '')
  const cut = findSqlTrailingClauseIndex(trimmed)
  const head = trimmed.slice(0, cut).trimEnd()
  const tail = trimmed.slice(cut).trimStart()
  const tailPart = tail ? ` ${tail}` : ''
  if (/\bWHERE\b/i.test(topLevelSql(head))) {
    return `${head} AND ${predicate}${tailPart}`.trim()
  }
  return `${head} WHERE ${predicate}${tailPart}`.trim()
}

/**
 * Replace existing top-level ORDER BY … or append before LIMIT.
 * `orderByClause` should include the `ORDER BY` keyword.
 */
export function replaceOrInsertOrderBy(sql: string, orderByClause: string): string {
  const trimmed = sql.trim().replace(/;+\s*$/, '')
  const flat = topLevelSql(trimmed)
  const orderMatch = /\bORDER\s+BY\b/i.exec(flat)
  if (orderMatch) {
    const afterOrderBy = flat.slice(orderMatch.index + orderMatch[0].length)
    const limitMatch = /\bLIMIT\b/i.exec(afterOrderBy)
    const end = limitMatch ? orderMatch.index + orderMatch[0].length + limitMatch.index : trimmed.length
    const before = trimmed.slice(0, orderMatch.index).trimEnd()
    const after = trimmed.slice(end).trimStart()
    return `${before} ${orderByClause.trim()}${after ? ` ${after}` : ''}`.trim()
  }
  const limitMatch = /\bLIMIT\b/i.exec(flat)
  if (limitMatch) {
    const before = trimmed.slice(0, limitMatch.index).trimEnd()
    const after = trimmed.slice(limitMatch.index)
    return `${before} ${orderByClause.trim()} ${after}`.trim()
  }
  return `${trimmed} ${orderByClause.trim()}`.trim()
}

export const DEFAULT_SCROLL_PAGE_SIZE = 1000
