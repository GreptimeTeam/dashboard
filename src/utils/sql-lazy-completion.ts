import { type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { PostgreSQL } from '@codemirror/lang-sql'
import type { Extension } from '@codemirror/state'
import editorAPI from '@/api/editor'
import useAppStore from '@/store/modules/app'
import useTableSchemaStore from '@/store/modules/table-schema'
import { getSqlCompletionContext } from './sql-completion-context'

/** Max table names returned per keystroke search. */
export const SQL_COMPLETION_TABLE_LIMIT = 20
/** Remember recently described tables for SELECT-before-FROM hints. */
const RECENT_TABLE_LIMIT = 5

const recentTables: string[] = []

const rememberTable = (table: string) => {
  const name = table.trim()
  if (!name) return
  const idx = recentTables.findIndex((item) => item.toLowerCase() === name.toLowerCase())
  if (idx >= 0) recentTables.splice(idx, 1)
  recentTables.unshift(name)
  if (recentTables.length > RECENT_TABLE_LIMIT) recentTables.pop()
}

/** Test helper — clear recent-table LRU between cases. */
export const resetRecentTablesForTests = () => {
  recentTables.splice(0, recentTables.length)
}

const tableOptionsFromRecords = (records: { schema?: { column_schemas?: { name: string }[] }; rows?: string[][] }) => {
  const schemas = records?.schema?.column_schemas || []
  const nameIndex = schemas.findIndex((col) => col.name === 'table_name')
  if (nameIndex < 0 || !records?.rows?.length) return [] as string[]
  return records.rows.map((row) => String(row[nameIndex] ?? '')).filter(Boolean)
}

const searchTableNames = async (keyword: string): Promise<string[]> => {
  const db = useAppStore().database
  try {
    const res: any = await editorAPI.getTables(SQL_COMPLETION_TABLE_LIMIT, 0, db, keyword)
    return tableOptionsFromRecords(res?.output?.[0]?.records)
  } catch {
    return []
  }
}

const loadColumns = async (table: string) => {
  try {
    const columns = await useTableSchemaStore().ensureTableSchema(table)
    rememberTable(table)
    return columns
  } catch {
    return []
  }
}

const toTableCompletions = (names: string[]): Completion[] =>
  names.map((name) => ({
    label: name,
    type: 'class',
    boost: 2,
    detail: 'table',
  }))

const toColumnCompletions = (columns: { name: string; data_type?: string }[], detailPrefix?: string): Completion[] =>
  columns.map((col) => ({
    label: col.name,
    type: 'property',
    boost: 3,
    detail: detailPrefix ? `${detailPrefix}${col.data_type ? `: ${col.data_type}` : ''}` : col.data_type,
  }))

/**
 * On-demand SQL completions: table search (LIMIT) + lazy columns for FROM tables.
 * Keywords still come from `@codemirror/lang-sql`.
 */
export const lazySqlCompletionSource = async (context: CompletionContext): Promise<CompletionResult | null> => {
  const word = context.matchBefore(/("[^"]*"?|[A-Za-z_][\w$]*\.?[A-Za-z_\d$]*|\.)/)
  if (!word && !context.explicit) return null

  const doc = context.state.doc.toString()
  const ctx = getSqlCompletionContext(doc, context.pos)
  if (!ctx) return null

  const tokenText = word?.text || ''
  const tokenFrom = word?.from ?? context.pos
  const dot = tokenText.lastIndexOf('.')
  const filterToken = dot >= 0 ? tokenText.slice(dot + 1).replace(/^"|"$/g, '') : tokenText.replace(/^"|"$/g, '')
  const optionFrom = dot >= 0 ? tokenFrom + dot + 1 : tokenFrom

  const withFrom = (options: Completion[]): CompletionResult => ({
    from: optionFrom,
    options,
    filter: true,
  })

  if (ctx.mode === 'tables') {
    const names = await searchTableNames(filterToken)
    if (!names.length) return null
    return withFrom(toTableCompletions(names))
  }

  if (ctx.mode === 'columns') {
    const tables = ctx.qualifier ? [ctx.qualifier] : [...ctx.fromTables]
    if (tables.length) {
      const columnGroups = await Promise.all(tables.map((table) => loadColumns(table)))
      const options: Completion[] = []
      tables.forEach((table, index) => {
        const detail = tables.length > 1 ? `${table} ` : undefined
        options.push(...toColumnCompletions(columnGroups[index] || [], detail))
      })
      if (!options.length) return null
      return withFrom(options)
    }
  }

  // SELECT-before-FROM: recent tables' columns + limited table-name search.
  if (ctx.mode === 'general') {
    const options: Completion[] = []
    if (recentTables.length) {
      const columnGroups = await Promise.all(recentTables.map((table) => loadColumns(table)))
      recentTables.forEach((table, index) => {
        options.push(...toColumnCompletions(columnGroups[index] || [], `${table} `))
      })
    }
    if (filterToken.length >= 1 || context.explicit) {
      options.push(...toTableCompletions(await searchTableNames(filterToken)))
    }
    if (!options.length) return null
    return withFrom(options)
  }

  return null
}

/** Registers the lazy source on the same dialect language used by `sql({ dialect: PostgreSQL })`. */
export default function createLazySqlCompletionExtension(): Extension {
  return PostgreSQL.language.data.of({
    autocomplete: lazySqlCompletionSource,
  })
}
