import { getTableRefForSql, quoteIdent } from './sql'

export type TableShortcutType = 'select*100' | 'select100' | 'count' | 'where=' | 'max' | 'min' | 'where<'

type TableShortcutInput = {
  type: string
  table: string
  database?: string
  timeIndexName?: string
  columnName?: string
}

export type TableSqlShortcut = {
  code: string
  /** Number of characters to place the cursor back from the end of `code`. */
  cursorBack: number
}

const NO_TIME_INDEX = '%TIMESTAMP%'

/**
 * The sidebar uses '' while metadata is still unknown and '%TIMESTAMP%' once a
 * describe returned no time index. Both mean "do not emit ORDER BY on time".
 */
function timeIndexColumn(name?: string): string {
  return name && name !== NO_TIME_INDEX ? name : ''
}

/**
 * SQL inserted by the table tree's quick actions.
 *
 * A SELECT over a table with a time index deliberately has no LIMIT: Table
 * Query owns the page size and rewrites it into time-keyset pages. Without a
 * time index (or before metadata resolves) keep the preview bounded.
 */
export function buildTableShortcutSql(input: TableShortcutInput): TableSqlShortcut {
  const from = getTableRefForSql({ table: input.table, database: input.database })
  const timeIndexName = timeIndexColumn(input.timeIndexName)
  const column = quoteIdent(input.columnName || input.table)
  const orderBySuffix = timeIndexName ? ` ORDER BY ${quoteIdent(timeIndexName)} DESC` : ''
  const limitClause = timeIndexName ? '' : ' LIMIT 100'

  switch (input.type as TableShortcutType) {
    case 'select*100':
      return {
        code: `SELECT * FROM ${from}${orderBySuffix}${limitClause};`,
        cursorBack: 0,
      }
    case 'count':
      // The grouping key must be projected; otherwise the count rows cannot be
      // attributed to the tag they belong to.
      return {
        code: `SELECT ${column}, count(*) AS count FROM ${from} GROUP BY ${column};`,
        cursorBack: 0,
      }
    case 'where=': {
      // Leave the comparison value for the user, with the cursor before ORDER BY.
      const tail = `${orderBySuffix};`
      return {
        code: `SELECT * FROM ${from} WHERE ${column} = ${tail}`,
        cursorBack: tail.length,
      }
    }
    case 'select100':
      return {
        code: `SELECT ${column} FROM ${from}${orderBySuffix} LIMIT 100;`,
        cursorBack: 0,
      }
    case 'max':
      return {
        code: `SELECT max(${column}) FROM ${from};`,
        cursorBack: 0,
      }
    case 'min':
      return {
        code: `SELECT min(${column}) FROM ${from};`,
        cursorBack: 0,
      }
    case 'where<': {
      const tail = `${orderBySuffix}${limitClause};`
      return {
        code: `SELECT * FROM ${from} WHERE ${quoteIdent(timeIndexName || input.columnName || input.table)} < ${tail}`,
        cursorBack: tail.length,
      }
    }
    default:
      return { code: '', cursorBack: 0 }
  }
}

export default buildTableShortcutSql
