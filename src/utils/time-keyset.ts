import { compareColumnTime } from './log-keyset-window'
import { topLevelSql } from './sql-top-level'

export type KeysetOrderDir = 'DESC' | 'ASC'
/** older = page toward smaller keys under DESC; newer = opposite. */
export type KeysetPageDirection = 'older' | 'newer'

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
  const tailPart = tail ? `\n${tail}` : ''
  const where = /\bWHERE\b/i.exec(topLevelSql(head))
  if (where) {
    const from = head.slice(0, where.index).trimEnd()
    const filter = head.slice(where.index + where[0].length).trim()
    return `${from} WHERE (\n${filter}\n) AND (${predicate})${tailPart}`
  }
  return `${head}\nWHERE (${predicate})${tailPart}`
}

export const DEFAULT_SCROLL_PAGE_SIZE = 1000
