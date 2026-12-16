import { dateTypes, numberTypes } from '@/constants/column-types'
import type { SchemaType, RecordsType, ResultType } from '@/store/modules/code-run/types'
import type { ColumnType } from '@/types/query'

export interface NormalizedTableModel {
  columns: ColumnType[]
  rows: Record<string, unknown>[]
  displayedColumns: string[]
  tsColumn: ColumnType | null
}

// Pages share the result schema. Reusing its columns avoids reloading the grid on append.
const normalizedColumns = new WeakMap<SchemaType[], Omit<NormalizedTableModel, 'rows'>>()

function columnNameToDataIndex(columnName: string) {
  return columnName.replace(/\./gi, '-')
}

/** Same selection rules as sql-builder tsColumn computed */
function pickTsColumn(columns: ColumnType[]): ColumnType | null {
  if (!columns.length) return null

  const tsColumns = columns.filter((col) => col.data_type.toLowerCase().includes('timestamp'))
  const tsIndexColumns = tsColumns.filter((col) => col.semantic_type === 'TIMESTAMP')
  return tsIndexColumns.length ? tsIndexColumns[0] : tsColumns[0] ?? null
}

function normalizeColumns(columnSchemas: SchemaType[]): Omit<NormalizedTableModel, 'rows'> {
  const cached = normalizedColumns.get(columnSchemas)
  if (cached) return cached
  const timeColumnNames = columnSchemas
    .filter((column: SchemaType) => dateTypes.includes(column.data_type))
    .map((column: SchemaType) => column.name)

  const columns = columnSchemas
    .map((column: SchemaType) => {
      return {
        name: columnNameToDataIndex(column.name),
        title: column.name,
        data_type: column.data_type,
        semantic_type: column.semantic_type ?? '',
      } as ColumnType
    })
    .sort((a, b) => +timeColumnNames.includes(b.title || b.name) - +timeColumnNames.includes(a.title || a.name))

  const model = { columns, displayedColumns: columns.map(({ name }) => name), tsColumn: pickTsColumn(columns) }
  normalizedColumns.set(columnSchemas, model)
  return model
}

function normalizeRow(row: unknown[], columnSchemas: SchemaType[]) {
  const tempRow: Record<string, unknown> = {}
  ;(row || []).forEach((item: unknown, index: number) => {
    const rawColumnName = columnSchemas[index]?.name
    if (!rawColumnName) return

    const columnName = columnNameToDataIndex(rawColumnName)
    const type = columnSchemas[index]?.data_type
    let normalizedItem = item
    if (numberTypes.includes(type) && typeof normalizedItem === 'string') {
      if (type !== 'Int64' && type !== 'UInt64' && type !== 'Float64') {
        normalizedItem = Number(normalizedItem)
      }
    }
    tempRow[columnName] = normalizedItem
  })
  return tempRow
}

export function normalizeRecordsToTableModel(records?: RecordsType): NormalizedTableModel {
  const columnSchemas = records?.schema?.column_schemas
  if (!records || !columnSchemas?.length) {
    return { columns: [], rows: [], displayedColumns: [], tsColumn: null }
  }

  return { ...normalizeColumns(columnSchemas), rows: records.rows.map((row) => normalizeRow(row, columnSchemas)) }
}

// Query pages replace the rows array and preserve the prefix by reference.
// Cache per tab, so scrolling one tab does not convert the others again.
export function createResultRowsMapper(mapRow: typeof normalizeRow) {
  const cache = new WeakMap<ResultType, { source: RecordsType['rows']; rows: Record<string, unknown>[] }>()
  return (result: ResultType) => {
    const { records, paging } = result
    const source = records.rows
    const count = paging?.mode === 'client' ? Math.min(paging.visibleRows, source.length) : source.length
    const previous = cache.get(result)
    if (previous?.source === source && previous.rows.length === count) return previous.rows
    let from = 0
    if (previous) {
      const max = Math.min(previous.rows.length, count)
      while (from < max && previous.source[from] === source[from]) from += 1
    }
    const rows = previous ? previous.rows.slice(0, from) : []
    for (let i = from; i < count; i += 1) rows.push(mapRow(source[i], records.schema.column_schemas))
    cache.set(result, { source, rows })
    return rows
  }
}

const mapTableRows = createResultRowsMapper(normalizeRow)

export function normalizeQueryResult(result: ResultType): NormalizedTableModel {
  return { ...normalizeColumns(result.records.schema.column_schemas), rows: mapTableRows(result) }
}
