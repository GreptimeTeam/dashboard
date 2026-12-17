import type { ColumnSchema, TableSchema } from '@/types/table-schema'
import { parseTimePagingSelect } from './table-query-paging'
import { quoteIdent, quoteTableIdentity, sqlStringLiteral } from './sql'

export type QueryPaging = 'time' | 'preview' | 'bounded' | 'scalar'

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
  dividerBefore?: boolean
}

export type ColumnKind = 'timestamp' | 'number' | 'string' | 'boolean' | 'other'

// GROUP BY and DISTINCT recipes intentionally put LIMIT 100 in the editor.
// Leave browsing and filtering uncapped here so the executor can use a time cursor
// or apply the preview limit after the user finishes editing the SQL.
const LIMIT = 100
const RECENT_15M = '15 minutes'
const RECENT_1H = '1 hour'

function from(schema: TableSchema): string {
  return quoteTableIdentity({ database: schema.database, table: schema.table })
}

function timeOrder(column?: string): string {
  return column ? ` ORDER BY ${quoteIdent(column)} DESC` : ''
}

function finish(sql: string, paging: QueryPaging, selection?: QuerySelection): GeneratedQuery {
  if (paging === 'time' && !parseTimePagingSelect(sql)) return { sql, paging: 'preview', selection }
  return { sql, paging, selection }
}

function windowPredicate(column: string, interval = RECENT_15M): string {
  const name = quoteIdent(column)
  return `${name} >= NOW() - INTERVAL ${sqlStringLiteral(interval)} AND ${name} <= NOW()`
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
  mode: 'quoted' | 'token' | 'contains'
): GeneratedQuery {
  const prefix = `SELECT * FROM ${from(schema)} WHERE ${quoteIdent(column.name)} ${operator} `
  const suffix = `${timeOrder(schema.timeIndex)};`
  if (mode === 'contains') {
    const cursor = prefix.length + 2
    return finish(`${prefix}'%%'${suffix}`, schema.timeIndex ? 'time' : 'preview', { from: cursor, to: cursor })
  }
  const built = mode === 'quoted' ? quotedPlaceholder(prefix, value, suffix) : tokenPlaceholder(prefix, value, suffix)
  return finish(built.sql, schema.timeIndex ? 'time' : 'preview', built.selection)
}

export function classifyColumn(column: ColumnSchema): ColumnKind {
  const type = column.dataType.trim()
  if (
    column.semanticType === 'TIMESTAMP' ||
    /^(?:timestamp(?:second|millisecond|microsecond|nanosecond|\(\d\))?|datetime)$/i.test(type)
  )
    return 'timestamp'
  if (/^bool(?:ean)?$/i.test(type)) return 'boolean'
  if (/^(?:u?int(?:8|16|32|64)?|float(?:32|64)?|double|decimal(?:128|256)?(?:\(\s*\d+\s*,\s*\d+\s*\))?)$/i.test(type))
    return 'number'
  if (/^(?:string|text|(?:var)?char(?:\(\d+\))?)$/i.test(type)) return 'string'
  return 'other'
}

const RECIPES: Record<string, QueryRecipe> = {
  'table.browse': { id: 'table.browse', labelKey: 'tableMenu.queryTable' },
  'table.recent15m': { id: 'table.recent15m', labelKey: 'tableMenu.recent15m' },
  'table.count15m': { id: 'table.count15m', labelKey: 'tableMenu.countRows15m' },
  'table.count': { id: 'table.count', labelKey: 'tableMenu.countRows' },
  'timestamp.recent15m': { id: 'timestamp.recent15m', dividerBefore: true, labelKey: 'tableMenu.recent15m' },
  'timestamp.recent1h': { id: 'timestamp.recent1h', labelKey: 'tableMenu.recent1h' },
  'timestamp.range': { id: 'timestamp.range', labelKey: 'tableMenu.timeRange' },
  'tag.filter': { id: 'tag.filter', labelKey: 'tableMenu.filterBy' },
  'tag.group15m': { id: 'tag.group15m', labelKey: 'tableMenu.countBy15m' },
  'tag.group': { id: 'tag.group', labelKey: 'tableMenu.countBy' },
  'tag.distinct15m': { id: 'tag.distinct15m', dividerBefore: true, labelKey: 'tableMenu.distinctValues15m' },
  'tag.distinct': { id: 'tag.distinct', dividerBefore: true, labelKey: 'tableMenu.distinctValues' },
  'number.filter': { id: 'number.filter', labelKey: 'tableMenu.greaterThan' },
  'number.avg15m': { id: 'number.avg15m', dividerBefore: true, labelKey: 'tableMenu.queryAvg15m' },
  'number.avg': { id: 'number.avg', dividerBefore: true, labelKey: 'tableMenu.queryAvg' },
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

function columnRecipes(column: ColumnSchema, hasTime: boolean): QueryRecipe[] {
  const kind = classifyColumn(column)
  const ids: string[] = []
  if (kind === 'timestamp') ids.push('timestamp.recent15m', 'timestamp.recent1h', 'timestamp.range')
  else if (kind !== 'other' && column.semanticType === 'TAG') {
    ids.push(
      hasTime ? 'tag.group15m' : 'tag.group',
      hasTime ? 'tag.distinct15m' : 'tag.distinct',
      'column.query',
      'tag.filter'
    )
  } else if (kind === 'number') {
    ids.push(
      hasTime ? 'number.avg15m' : 'number.avg',
      hasTime ? 'number.max15m' : 'number.max',
      hasTime ? 'number.min15m' : 'number.min',
      'column.query',
      'number.filter'
    )
  } else if (kind === 'boolean') ids.push('boolean.true', 'boolean.false', 'column.query')
  else if (kind === 'string') ids.push('column.query', 'string.like', 'string.filter')
  else ids.push('column.query')
  if (kind === 'timestamp') ids.push('column.query')
  return ids.map((id) => RECIPES[id])
}

export function getColumnQueryRecipes(schema: TableSchema, columnName: string): QueryRecipe[] {
  const column = schema.columns.find((item) => item.name === columnName)
  if (!column) return []
  return columnRecipes(column, Boolean(schema.timeIndex))
}

function generateTableRecipe(id: string, table: string, timeIndex: string | undefined): GeneratedQuery | null {
  if (id === 'table.browse') {
    if (timeIndex) return finish(`SELECT * FROM ${table}${timeOrder(timeIndex)};`, 'time')
    return finish(`SELECT * FROM ${table};`, 'preview')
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
  table: string,
  now: number
): GeneratedQuery | null {
  const columnName = column.name
  const { timeIndex } = schema
  const window = timeIndex ? windowPredicate(timeIndex) : ''

  switch (id) {
    case 'timestamp.recent15m':
    case 'timestamp.recent1h':
    case 'timestamp.range': {
      const prefix = `SELECT * FROM ${table} WHERE `
      const suffix = `${timeOrder(columnName)};`
      if (id === 'timestamp.range') {
        const start = new Date(now - 3600000).toISOString()
        const end = new Date(now).toISOString()
        const name = quoteIdent(columnName)
        const built = quotedPlaceholder(
          `${prefix}${name} >= `,
          start,
          ` AND ${name} <= ${sqlStringLiteral(end)}${suffix}`
        )
        return finish(built.sql, 'time', built.selection)
      }
      const interval = id === 'timestamp.recent15m' ? RECENT_15M : RECENT_1H
      return finish(`${prefix}${windowPredicate(columnName, interval)}${suffix}`, 'time')
    }
    case 'tag.filter': {
      const kind = classifyColumn(column)
      if (kind === 'number') return columnFilterQuery(schema, column, '=', '0', 'token')
      if (kind === 'boolean') return columnFilterQuery(schema, column, '=', 'TRUE', 'token')
      if (kind === 'string') return columnFilterQuery(schema, column, '=', '', 'quoted')
      return null
    }
    case 'tag.group15m':
    case 'tag.group': {
      const name = quoteIdent(columnName)
      const alias = columnName.toLowerCase() === 'count' ? '"row_count"' : '"count"'
      const where = id === 'tag.group15m' ? ` WHERE ${window}` : ''
      return finish(
        `SELECT ${name}, COUNT(*) AS ${alias} FROM ${table}${where} GROUP BY ${name} ORDER BY ${alias} DESC LIMIT ${LIMIT};`,
        'bounded'
      )
    }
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
      return columnFilterQuery(schema, column, 'LIKE', '', 'contains')
    case 'boolean.true':
      return columnFilterQuery(schema, column, '=', 'TRUE', 'token')
    case 'boolean.false':
      return columnFilterQuery(schema, column, '=', 'FALSE', 'token')
    case 'column.query': {
      const fields = timeIndex && timeIndex !== columnName ? [columnName, timeIndex] : [columnName]
      const select = `SELECT ${fields.map(quoteIdent).join(', ')} FROM ${table}`
      if (timeIndex) return finish(`${select}${timeOrder(timeIndex)};`, 'time')
      return finish(`${select};`, 'preview')
    }
    default:
      return null
  }
}

export function generateTableQueryRecipe(
  id: string,
  schema: TableSchema,
  columnName?: string,
  now = Date.now()
): GeneratedQuery | null {
  const table = from(schema)
  if (columnName === undefined) return generateTableRecipe(id, table, schema.timeIndex)
  const column = schema.columns.find((item) => item.name === columnName)
  if (!column || !columnRecipes(column, Boolean(schema.timeIndex)).some((recipe) => recipe.id === id)) return null
  return generateColumnRecipe(id, schema, column, table, now)
}
