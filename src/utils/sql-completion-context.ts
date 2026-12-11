import { bareTableName, findStatementAtPosition, parseSqlStatements } from '@/utils/sql'

export type SqlCompletionMode = 'tables' | 'columns' | 'general'

export interface SqlCompletionContext {
  /** Absolute doc offsets of the active statement. */
  statementStart: number
  statementEnd: number
  /** Text of the active statement. */
  statementText: string
  /** Tables from FROM/JOIN/UPDATE/INTO in this statement (bare names). */
  fromTables: string[]
  /** alias (lower) → bare table name */
  aliases: Record<string, string>
  /** `t.` / `"t".` qualifier before the cursor, if any. */
  qualifier: string | null
  mode: SqlCompletionMode
}

const IDENT = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)`
const QUALIFIED = String.raw`(?:${IDENT}\.)?${IDENT}`

/** Strip matching pairs roughly so FROM inside subqueries still works for simple cases. */
const FROM_JOIN_RE = new RegExp(
  String.raw`\b(?:from|join|update|into)\s+(${QUALIFIED})(?:\s+(?:as\s+)?(${IDENT}))?`,
  'gi'
)

const unquote = (raw: string) => bareTableName(raw.replace(/^"|"$/g, ''))

/**
 * Collect FROM/JOIN/UPDATE/INTO targets and optional aliases from a statement.
 */
export const extractFromTables = (statementText: string) => {
  const fromTables: string[] = []
  const aliases: Record<string, string> = {}
  FROM_JOIN_RE.lastIndex = 0
  let match = FROM_JOIN_RE.exec(statementText)
  while (match) {
    const table = unquote(match[1] || '')
    if (table && table !== '(') {
      if (!fromTables.includes(table)) fromTables.push(table)
      const aliasRaw = match[2]
      if (aliasRaw) {
        const alias = unquote(aliasRaw).toLowerCase()
        if (
          alias &&
          alias !== 'as' &&
          !/^(where|on|join|left|right|inner|outer|full|cross|group|order|limit|set)$/i.test(alias)
        ) {
          aliases[alias] = table
        }
      }
    }
    match = FROM_JOIN_RE.exec(statementText)
  }
  return { fromTables, aliases }
}

const resolveQualifierTable = (
  qualifier: string,
  fromTables: string[],
  aliases: Record<string, string>
): string | null => {
  const key = qualifier.toLowerCase()
  if (aliases[key]) return aliases[key]
  const exact = fromTables.find((table) => table.toLowerCase() === key)
  return exact || null
}

/**
 * Infer completion mode for the SQL editor cursor.
 * Uses the full statement (including text after the cursor) so `SELECT | FROM t` sees `t`.
 */
export const getSqlCompletionContext = (doc: string, pos: number): SqlCompletionContext | null => {
  const statements = parseSqlStatements(doc)
  const at = findStatementAtPosition(statements, pos)
  if (!at) return null

  const { statement } = at
  const statementText = statement.text
  const before = doc.slice(statement.start, pos)
  const { fromTables, aliases } = extractFromTables(statementText)

  const qualMatch = before.match(new RegExp(String.raw`(?:^|[\s,(])(${IDENT})\.\s*(?:${IDENT})?$`, 'i'))
  const qualifier = qualMatch ? unquote(qualMatch[1]) : null

  const trimmedBefore = before.replace(/\s+$/u, '')
  // True for `FROM`, `FROM t`, `JOIN db.t` right before the cursor (trailing space ignored).
  const afterFromJoin =
    /\b(?:from|join|into|update|table)(?:\s+(?:(?:[A-Za-z_][\w$]*|"[^"]*")\.)?(?:[A-Za-z_][\w$]*|"[^"]*")?)?$/i.test(
      trimmedBefore
    )

  let mode: SqlCompletionMode = 'general'
  if (qualifier) {
    mode = 'columns'
  } else if (afterFromJoin) {
    mode = 'tables'
  } else if (fromTables.length > 0) {
    mode = 'columns'
  } else {
    mode = 'general'
  }

  return {
    statementStart: statement.start,
    statementEnd: statement.end,
    statementText,
    fromTables,
    aliases,
    qualifier: qualifier ? resolveQualifierTable(qualifier, fromTables, aliases) || qualifier : null,
    mode,
  }
}
