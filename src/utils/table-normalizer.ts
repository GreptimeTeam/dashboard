import { dateTypes, numberTypes } from '@/constants/column-types'
import type { SchemaType, RecordsType } from '@/store/modules/code-run/types'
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

export function normalizeRecordsToTableModel(records?: RecordsType): NormalizedTableModel {
  const columnSchemas = records?.schema?.column_schemas
  if (!columnSchemas?.length) {
    return { columns: [], rows: [], displayedColumns: [], tsColumn: null }
  }

  const rows = (records?.rows || []).map((row: any[]) => {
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
  })

  return { ...normalizeColumns(columnSchemas), rows }
}
