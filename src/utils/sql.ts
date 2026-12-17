import { format as sqlFormat } from 'sql-formatter'
import { formatPromqlQuery, type PromqlFormatResponse } from '@/api/formatter'
import { Message } from '@arco-design/web-vue'
import i18n from '@/locale'
import type { TableIdentity } from '@/types/table-schema'
import compactFormattedSql from './sql-format-compact'
import { maskSqlLiterals } from './sql-top-level'

type SqlStatement = {
  text: string
  start: number
  end: number
  /** Inline comments after a semicolon belong to this cursor range only. */
  commentEnd?: number
}

/** Store offsets for the trimmed statement content so they match the editor document. */
const pushSqlStatement = (statements: SqlStatement[], sql: string, from: number, toInclusive: number) => {
  const raw = sql.substring(from, toInclusive + 1)
  const text = raw.trim()
  if (!maskSqlLiterals(text, true).replace(/;$/, '').trim()) return

  const lead = raw.length - raw.trimStart().length
  const trail = raw.length - raw.trimEnd().length
  const start = from + lead
  const end = Math.max(start, toInclusive - trail)

  statements.push({ text, start, end })
}

export const parseSqlStatements = (sql: string): SqlStatement[] => {
  if (!sql) return []

  const statements: SqlStatement[] = []
  let currentStart = 0
  const trailingComment = /[ \t]*--[^\r\n]*/y
  const masked = maskSqlLiterals(sql)
  for (let i = 0; i < masked.length; i += 1) {
    if (masked[i] === ';') {
      pushSqlStatement(statements, sql, currentStart, i)
      currentStart = i + 1
      const statement = statements[statements.length - 1]
      trailingComment.lastIndex = currentStart
      if (statement?.end === i && trailingComment.test(sql)) {
        currentStart = trailingComment.lastIndex
        statement.commentEnd = currentStart
      }
    }
  }

  // Add the last statement if it doesn't end with a semicolon
  if (currentStart < sql.length) {
    pushSqlStatement(statements, sql, currentStart, sql.length - 1)
  }

  return statements
}

// Find which statement contains the cursor - pure function
export const findStatementAtPosition = (statements: SqlStatement[], position: number) => {
  if (statements.length === 0) return null

  // Include the insertion point after the semicolon and up to the end of an inline comment.
  if (position > 0) {
    for (let i = 0; i < statements.length; i += 1) {
      const { end, commentEnd } = statements[i]
      if (position > end && position <= (commentEnd ?? end + 1)) {
        return { statement: statements[i], index: i }
      }
    }
  }

  // Regular case - find which statement contains our cursor
  const statement = statements.find((stmt) => position >= stmt.start && position <= stmt.end)
  if (statement) {
    return { statement, index: statements.indexOf(statement) }
  }

  // Whitespace before a statement belongs to that upcoming statement
  // (leading indentation/blank lines), not the previous one.
  const nextStatement = statements.findIndex((stmt) => position < stmt.start)
  if (nextStatement >= 0) {
    return { statement: statements[nextStatement], index: nextStatement }
  }

  // Cursor in trailing whitespace after the last statement (e.g. below `;`)
  for (let i = statements.length - 1; i >= 0; i -= 1) {
    if (position > statements[i].start) {
      return { statement: statements[i], index: i }
    }
  }

  return null
}

/** Statements intersecting a CodeMirror selection `[from, to)` (to exclusive). */
export const findStatementsInSelection = (statements: SqlStatement[], from: number, to: number) => {
  if (to <= from) return []
  const lastSelected = to - 1
  return statements
    .map((statement, index) => ({ statement, index }))
    .filter(({ statement }) => {
      if (statement.end < from || statement.start > lastSelected) return false
      // Mask the whole statement first: a selection may begin inside a comment.
      const code = maskSqlLiterals(statement.text, true)
      return /[^\s;]/.test(code.slice(Math.max(0, from - statement.start), to - statement.start))
    })
}

/**
 * Locate the statements in the editor document that match a SQL run coming from
 * outside the editor (e.g. a Query Guide/share URL). Returns the editor's full
 * source statements plus the matching indices, so results keep a valid
 * sourceRange and can reveal the exact statement in the editor.
 */
export function findExecutedSqlProvenance(doc: string, sql: string) {
  const sourceStatements = parseSqlStatements(doc)
  const executedStatements = parseSqlStatements(sql)
  if (!sourceStatements.length || !executedStatements.length) return undefined

  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim()
  const targets = executedStatements.map((statement) => normalize(statement.text))
  // Search from the end: appended/duplicate SQL should map to the latest copy.
  for (let start = sourceStatements.length - targets.length; start >= 0; start -= 1) {
    if (targets.every((text, offset) => normalize(sourceStatements[start + offset].text) === text)) {
      return {
        sourceStatements,
        executedStatementIndexes: targets.map((_, offset) => start + offset),
      }
    }
  }
  return undefined
}

export const sqlFormatter = (code: string) => {
  try {
    const trimmed = code.trim()
    if (!trimmed) return code
    const isInsert = /^INSERT\s+INTO/i.test(trimmed)
    let formatted

    try {
      formatted = sqlFormat(trimmed, {
        language: 'postgresql',
        keywordCase: 'preserve',
        // Wider expressions + compact post-pass → fewer wasted lines per statement.
        expressionWidth: isInsert ? 160 : 100,
        tabWidth: 2,
        linesBetweenQueries: 1,
      })

      // Special post-processing for INSERT statements to keep VALUES on single line
      if (isInsert) {
        formatted = formatted.replace(
          /\(\s+(['"][^'"]*['"]|[^,)]+)\s*,\s*(['"][^'"]*['"]|[^,)]+)\s*(?:,\s*(['"][^'"]*['"]|[^,)]+)\s*)*\)/g,
          (match) => match.replace(/\s+/g, ' ')
        )
      }
      formatted = compactFormattedSql(formatted)
    } catch (formattingError) {
      console.warn(`Failed to format SQL statement: ${formattingError}`)
      Message.warning(i18n.global.t('sql.formatFailed'))
      formatted = trimmed.endsWith(';') ? trimmed : `${trimmed};`
    }
    return formatted
  } catch (error) {
    console.error('SQL formatting error:', error)
    return code
  }
}

export const promqlFormatter = async (code: string): Promise<string> => {
  try {
    const trimmed = code.trim()
    if (!trimmed) {
      return code
    }
    const response = await formatPromqlQuery(trimmed)
    if (response.status === 'success') {
      return response.data
    }
    console.warn('Unexpected response format from PromQL formatter:', response)
    return trimmed
  } catch (error) {
    console.error('PromQL formatting error:', error)
    return code
  }
}

export function debounce<T extends (...args: any[]) => any>(fn: T, delay: number): (...args: Parameters<T>) => void {
  let timer: number | null = null
  return (...args: Parameters<T>) => {
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(() => fn(...args), delay)
  }
}

/**
 * Replaces $timestart and $timeend placeholders in SQL string with actual timestamp values.
 * If time ranges are empty or incomplete, the placeholders are replaced with appropriate defaults.
 *
 * @param sql - The SQL string containing $timestart and $timeend placeholders
 * @param timeRanges - Array of time range values [startTs, endTs] or empty array
 * @returns SQL string with placeholders replaced
 */
export function replaceTimePlaceholders(sql: string, timeRanges: any[]): string {
  if (!sql) return sql

  let result = sql

  // Handle $timestart replacement
  if (result.includes('$timestart')) {
    if (timeRanges && timeRanges.length >= 1 && timeRanges[0]) {
      result = result.replace(/\$timestart/g, `${timeRanges[0]}`)
    } else {
      // Replace with minimal time when no valid time range is provided
      result = result.replace(/\$timestart/g, `'1970-01-01 00:00:00'`)
    }
  }

  // Handle $timeend replacement
  if (result.includes('$timeend')) {
    if (timeRanges && timeRanges.length >= 2 && timeRanges[1]) {
      result = result.replace(/\$timeend/g, `${timeRanges[1]}`)
    } else {
      // Replace with current timestamp as default

      result = result.replace(/\$timeend/g, `now()`)
    }
  }

  return result
}

/** Quote a single SQL identifier (column or bare table/schema name). Not for `schema.table`. */
export function quoteIdent(id: string): string {
  return `"${String(id).replace(/"/g, '""')}"`
}

/**
 * The dashboard stores a database as `<catalog>-<schema>` (e.g. `greptime-public`).
 * A hyphen means two SQL identifiers, not one quoted identifier; keep the
 * catalog/schema split aligned with the app store's tableCatalog/tableSchema.
 */
function quoteDatabaseReference(database: string): string {
  const separator = database.lastIndexOf('-')
  if (separator > 0 && separator < database.length - 1) {
    return `${quoteIdent(database.slice(0, separator))}.${quoteIdent(database.slice(separator + 1))}`
  }
  return quoteIdent(database)
}

/**
 * Quote a table from raw catalog names. Unlike `getTableRefForSql`, a dot in
 * `table` stays part of the table identifier instead of becoming a qualifier.
 */
export function quoteTableIdentity(identity: TableIdentity): string {
  const table = quoteIdent(identity.table)
  return identity.database ? `${quoteDatabaseReference(identity.database)}.${table}` : table
}

/** Quote a SQL string literal. Identifiers use `quoteIdent`; expressions stay raw. */
export function sqlStringLiteral(value: string): string {
  return `'${String(value).replace(/'/g, "''")}'`
}

function unquoteIdent(segment: string): string {
  return segment.replace(/^["'`]|["'`]$/g, '')
}

/**
 * Last identifier of a table ref for information_schema / queryState.table.
 * `"db"."t"` / `db.t` / `"t"` / `t` → `t`
 */
export function bareTableName(tableRef: string): string {
  const trimmed = (tableRef || '').trim()
  if (!trimmed) return ''
  const segments = trimmed.split('.')
  const last = segments[segments.length - 1] || ''
  return unquoteIdent(last)
}

/**
 * Primary table name for UI labels (result tabs, etc.).
 * Uses the first FROM / INTO / UPDATE / JOIN target; returns bare name without schema/quotes.
 */
const PRIMARY_TABLE_REG = /\b(?:from|into|update|join)\s+([^\s;,(]+)/i

export function primaryTableNameFromSql(sql: string): string {
  if (!sql?.trim()) return ''
  const match = sql.match(PRIMARY_TABLE_REG)
  const raw = match?.[1]?.trim()
  if (!raw || raw === '(') return ''
  return bareTableName(raw)
}

/**
 * Schema (or catalog.schema first segment) from a table ref, if qualified.
 * `"public"."t"` / `public.t` → `public`; bare `t` → undefined
 */
export function schemaFromTableRef(tableRef: string): string | undefined {
  const trimmed = (tableRef || '').trim()
  if (!trimmed || !trimmed.includes('.')) return undefined
  const segments = trimmed.split('.')
  if (segments.length < 2) return undefined
  const first = unquoteIdent(segments[0] || '')
  if (segments.length >= 3) {
    const schema = unquoteIdent(segments[1] || '')
    return first && schema ? `${first}-${schema}` : first || undefined
  }
  return first || undefined
}

/**
 * Canonical table reference for SQL FROM / JOIN.
 *
 * Rules (do not reinvent elsewhere — no `"${db}"."${table}"` or quoteIdent(qualified)):
 * - Bare table + database → `"db"."table"`, or `"catalog"."schema"."table"` for
 *   the dashboard's `<catalog>-<schema>` database names
 * - Already quoted or `schema.table` → normalize without re-prefixing database
 *   (legacy code-mode state that still holds a full SQL ref)
 */
export function getTableRefForSql(state: { table: string; database?: string }): string {
  const { table, database } = state
  const trimmed = (table || '').trim()
  if (!trimmed) return ''

  // Already a usable SQL identifier reference — do not re-quote or prefix.
  if (/^["'`]/.test(trimmed)) {
    return trimmed
  }
  if (trimmed.includes('.')) {
    return trimmed
      .split('.')
      .map((part) => quoteIdent(part))
      .join('.')
  }

  if (database) {
    return `${quoteDatabaseReference(database)}.${quoteIdent(trimmed)}`
  }

  return quoteIdent(trimmed)
}
