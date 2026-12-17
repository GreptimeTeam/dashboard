import type { ColumnSchema, TableSchema } from '@/types/table-schema'
import { isUnboundedSelect, parseTimePagingSelect } from './table-query-paging'
import { quoteIdent, quoteTableIdentity, sqlStringLiteral } from './sql'

export type QueryPaging = 'time' | 'bounded' | 'scalar'

export interface QuerySelection {
  from: number
  to: number
}

export interface GeneratedQuery {
  sql: string
  selection?: QuerySelection
  paging: QueryPaging
}

export interface QueryRecipe {
  id: string
  labelKey: string
}

export type ColumnKind = 'timestamp' | 'tag' | 'number' | 'string' | 'boolean'

const LIMIT = 100
const RECENT_15M = '15 minutes'
const RECENT_1H = '1 hour'

function from(schema: TableSchema): string {
  return quoteTableIdentity({ database: schema.database, table: schema.table })
}

function timeOrder(column?: string): string {
  return column ? ` ORDER BY ${quoteIdent(column)} DESC` : ''
}

function limitSuffix(column?: string, limit = LIMIT): string {
  return `${timeOrder(column)} LIMIT ${limit}`
}

function withLimit(sql: string, limit: number): string {
  const trimmed = sql.trimEnd()
  return trimmed.endsWith(';') ? `${trimmed.slice(0, -1)} LIMIT ${limit};` : `${trimmed} LIMIT ${limit}`
}

/** Final guard: never emit an unbounded time query when Table Query cannot page it. */
function finish(sql: string, paging: QueryPaging, selection?: QuerySelection): GeneratedQuery {
  if (paging === 'time' && !parseTimePagingSelect(sql)) {
    return { sql: withLimit(sql, LIMIT), paging: 'bounded', selection }
  }
  if (paging === 'bounded' && isUnboundedSelect(sql)) {
    return { sql: withLimit(sql, LIMIT), paging: 'bounded', selection }
  }
  return { sql, paging, selection }
}

function windowPredicate(column: string): string {
  return `${quoteIdent(column)} >= NOW() - INTERVAL ${sqlStringLiteral(RECENT_15M)}`
}

function quotedPlaceholder(prefix: string, value: string, suffix: string): { sql: string; selection: QuerySelection } {
  const literal = sqlStringLiteral(value)
  return {
    sql: `${prefix}${literal}${suffix}`,
    selection: { from: prefix.length + 1, to: prefix.length + literal.length - 1 },
  }
}

function tokenPlaceholder(prefix: string, value: string, suffix: string): { sql: string; selection: QuerySelection } {
  return {
    sql: `${prefix}${value}${suffix}`,
    selection: { from: prefix.length, to: prefix.length + value.length },
  }
}

function columnFilterQuery(
  schema: TableSchema,
  column: ColumnSchema,
  operator: string,
  value: string,
  mode: 'quoted' | 'token'
): GeneratedQuery {
  const prefix = `SELECT * FROM ${from(schema)} WHERE ${quoteIdent(column.name)} ${operator} `
  const suffix = schema.timeIndex ? `${timeOrder(schema.timeIndex)};` : ` LIMIT ${LIMIT};`
  const built = mode === 'quoted' ? quotedPlaceholder(prefix, value, suffix) : tokenPlaceholder(prefix, value, suffix)
  return finish(built.sql, schema.timeIndex ? 'time' : 'bounded', built.selection)
}

export function classifyColumn(column: ColumnSchema): ColumnKind {
  if (column.semanticType === 'TIMESTAMP') return 'timestamp'
  if (column.semanticType === 'TAG') return 'tag'
  const type = column.dataType.toLowerCase()
  if (type.includes('timestamp') || type.includes('date')) return 'timestamp'
  if (type.includes('bool')) return 'boolean'
  if (type.includes('int') || type.includes('float') || type.includes('double') || type.includes('decimal')) {
    return 'number'
  }
  return 'string'
}

const RECIPES: Record<string, QueryRecipe> = {
  'table.browse': { id: 'table.browse', labelKey: 'tableMenu.queryTable' },
  'table.recent15m': { id: 'table.recent15m', labelKey: 'tableMenu.recent15m' },
  'table.count15m': { id: 'table.count15m', labelKey: 'tableMenu.countRows15m' },
  'table.count': { id: 'table.count', labelKey: 'tableMenu.countRows' },
  'timestamp.recent15m': { id: 'timestamp.recent15m', labelKey: 'tableMenu.recent15m' },
  'timestamp.recent1h': { id: 'timestamp.recent1h', labelKey: 'tableMenu.recent1h' },
  'timestamp.range': { id: 'timestamp.range', labelKey: 'tableMenu.timeRange' },
  'tag.filter': { id: 'tag.filter', labelKey: 'tableMenu.filterBy' },
  'tag.group15m': { id: 'tag.group15m', labelKey: 'tableMenu.countBy15m' },
  'tag.group': { id: 'tag.group', labelKey: 'tableMenu.countBy' },
  'tag.distinct15m': { id: 'tag.distinct15m', labelKey: 'tableMenu.distinctValues15m' },
  'tag.distinct': { id: 'tag.distinct', labelKey: 'tableMenu.distinctValues' },
  'number.filter': { id: 'number.filter', labelKey: 'tableMenu.filterBy' },
  'number.avg15m': { id: 'number.avg15m', labelKey: 'tableMenu.queryAvg15m' },
  'number.avg': { id: 'number.avg', labelKey: 'tableMenu.queryAvg' },
  'number.max15m': { id: 'number.max15m', labelKey: 'tableMenu.queryMax15m' },
  'number.max': { id: 'number.max', labelKey: 'tableMenu.queryMax' },
  'number.min15m': { id: 'number.min15m', labelKey: 'tableMenu.queryMin15m' },
  'number.min': { id: 'number.min', labelKey: 'tableMenu.queryMin' },
  'string.filter': { id: 'string.filter', labelKey: 'tableMenu.filterBy' },
  'string.like': { id: 'string.like', labelKey: 'tableMenu.filterLike' },
  'boolean.true': { id: 'boolean.true', labelKey: 'tableMenu.isTrue' },
  'boolean.false': { id: 'boolean.false', labelKey: 'tableMenu.isFalse' },
  'column.query': { id: 'column.query', labelKey: 'tableMenu.queryColumn' },
}

export function getTableQueryRecipes(schema: TableSchema): QueryRecipe[] {
  const ids = ['table.browse']
  if (schema.timeIndex) ids.push('table.recent15m', 'table.count15m')
  else ids.push('table.count')
  return ids.map((id) => RECIPES[id])
}

export function getColumnQueryRecipes(schema: TableSchema, columnName: string): QueryRecipe[] {
  const column = schema.columns.find((item) => item.name === columnName)
  if (!column) return []
  const kind = classifyColumn(column)
  const hasTime = Boolean(schema.timeIndex)
  const ids: string[] = []
  if (kind === 'timestamp') ids.push('timestamp.recent15m', 'timestamp.recent1h', 'timestamp.range', 'column.query')
  else if (kind === 'tag') {
    ids.push(hasTime ? 'tag.group15m' : 'tag.group')
    ids.push(hasTime ? 'tag.distinct15m' : 'tag.distinct')
    ids.push('column.query')
    ids.push('tag.filter')
  } else if (kind === 'number') {
    ids.push(hasTime ? 'number.avg15m' : 'number.avg')
    ids.push(hasTime ? 'number.max15m' : 'number.max')
    ids.push(hasTime ? 'number.min15m' : 'number.min')
    ids.push('column.query')
    ids.push('number.filter')
  } else if (kind === 'boolean') {
    ids.push('boolean.true', 'boolean.false', 'column.query')
  } else {
    ids.push('column.query', 'string.like', 'string.filter')
  }
  return ids.map((id) => RECIPES[id])
}

function generateTableRecipe(id: string, table: string, timeIndex: string | undefined): GeneratedQuery | null {
  if (id === 'table.browse') {
    if (timeIndex) return finish(`SELECT * FROM ${table}${timeOrder(timeIndex)};`, 'time')
    return finish(`SELECT * FROM ${table} LIMIT ${LIMIT};`, 'bounded')
  }
  if (id === 'table.count') return finish(`SELECT COUNT(*) FROM ${table};`, 'scalar')
  if (!timeIndex) return null
  switch (id) {
    case 'table.recent15m':
      return finish(`SELECT * FROM ${table} WHERE ${windowPredicate(timeIndex)}${timeOrder(timeIndex)};`, 'time')
    case 'table.count15m':
      return finish(`SELECT COUNT(*) FROM ${table} WHERE ${windowPredicate(timeIndex)};`, 'scalar')
    default:
      return null
  }
}

function generateColumnRecipe(
  id: string,
  schema: TableSchema,
  column: ColumnSchema,
  table: string
): GeneratedQuery | null {
  const columnName = column.name
  const { timeIndex } = schema
  const window = timeIndex ? windowPredicate(timeIndex) : ''
  if (id.endsWith('15m') && !timeIndex) return null

  switch (id) {
    case 'timestamp.recent15m':
      return finish(`SELECT * FROM ${table} WHERE ${windowPredicate(columnName)}${timeOrder(columnName)};`, 'time')
    case 'timestamp.recent1h':
      return finish(
        `SELECT * FROM ${table} WHERE ${quoteIdent(columnName)} >= NOW() - INTERVAL ${sqlStringLiteral(
          RECENT_1H
        )}${timeOrder(columnName)};`,
        'time'
      )
    case 'timestamp.range': {
      const prefix = `SELECT * FROM ${table} WHERE ${quoteIdent(columnName)} >= NOW() - INTERVAL `
      const literal = sqlStringLiteral(RECENT_1H)
      const suffix = ` AND ${quoteIdent(columnName)} <= NOW()${timeOrder(columnName)};`
      return finish(`${prefix}${literal}${suffix}`, 'time', {
        from: prefix.length + 1,
        to: prefix.length + literal.length - 1,
      })
    }
    case 'tag.filter':
      return columnFilterQuery(schema, column, '=', '', 'quoted')
    case 'tag.group15m':
      return finish(
        `SELECT ${quoteIdent(columnName)}, COUNT(*) AS "count" FROM ${table} WHERE ${window} GROUP BY ${quoteIdent(
          columnName
        )} ORDER BY "count" DESC LIMIT ${LIMIT};`,
        'bounded'
      )
    case 'tag.group':
      return finish(
        `SELECT ${quoteIdent(columnName)}, COUNT(*) AS "count" FROM ${table} GROUP BY ${quoteIdent(
          columnName
        )} ORDER BY "count" DESC LIMIT ${LIMIT};`,
        'bounded'
      )
    case 'tag.distinct15m':
      return finish(
        `SELECT DISTINCT ${quoteIdent(columnName)} FROM ${table} WHERE ${window} LIMIT ${LIMIT};`,
        'bounded'
      )
    case 'tag.distinct':
      return finish(`SELECT DISTINCT ${quoteIdent(columnName)} FROM ${table} LIMIT ${LIMIT};`, 'bounded')
    case 'number.filter':
      return columnFilterQuery(schema, column, '>', '0', 'token')
    case 'number.avg15m':
      return finish(`SELECT AVG(${quoteIdent(columnName)}) FROM ${table} WHERE ${window};`, 'scalar')
    case 'number.avg':
      return finish(`SELECT AVG(${quoteIdent(columnName)}) FROM ${table};`, 'scalar')
    case 'number.max15m':
      return finish(`SELECT MAX(${quoteIdent(columnName)}) FROM ${table} WHERE ${window};`, 'scalar')
    case 'number.max':
      return finish(`SELECT MAX(${quoteIdent(columnName)}) FROM ${table};`, 'scalar')
    case 'number.min15m':
      return finish(`SELECT MIN(${quoteIdent(columnName)}) FROM ${table} WHERE ${window};`, 'scalar')
    case 'number.min':
      return finish(`SELECT MIN(${quoteIdent(columnName)}) FROM ${table};`, 'scalar')
    case 'string.filter':
      return columnFilterQuery(schema, column, '=', '', 'quoted')
    case 'string.like':
      return columnFilterQuery(schema, column, 'LIKE', '%', 'quoted')
    case 'boolean.true':
      return columnFilterQuery(schema, column, '=', 'TRUE', 'token')
    case 'boolean.false':
      return columnFilterQuery(schema, column, '=', 'FALSE', 'token')
    case 'column.query':
      return finish(`SELECT ${quoteIdent(columnName)} FROM ${table}${limitSuffix(timeIndex)};`, 'bounded')
    default:
      return null
  }
}

function generateRecipe(id: string, schema: TableSchema, column?: ColumnSchema): GeneratedQuery | null {
  const table = from(schema)
  if (!column) {
    return id.startsWith('table.') ? generateTableRecipe(id, table, schema.timeIndex) : null
  }
  return generateColumnRecipe(id, schema, column, table)
}

export function generateTableQueryRecipe(id: string, schema: TableSchema, columnName?: string): GeneratedQuery | null {
  const column = columnName ? schema.columns.find((item) => item.name === columnName) : undefined
  return generateRecipe(id, schema, column)
}
