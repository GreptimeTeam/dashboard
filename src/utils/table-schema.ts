import { SEMANTIC_TYPE_MAP } from '@/constants/column-types'
import type { RecordsType, SchemaType } from '@/store/modules/code-run/types'
import type { ColumnSchema, SemanticType, TableIdentity, TableSchema } from '@/types/table-schema'

function findColumnIndex(schemas: SchemaType[], names: string[]): number {
  return schemas.findIndex((schema) => names.includes(schema.name))
}

/** `DESC` uses display names; information_schema uses snake_case. Accept both. */
function parseNullable(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true
  return String(value).trim().toUpperCase() !== 'NO'
}

export function normalizeSemanticType(value: unknown): SemanticType | undefined {
  if (value === undefined || value === null) return undefined
  const raw = String(value).trim().toUpperCase()
  if (!raw) return undefined
  const mapped = SEMANTIC_TYPE_MAP[raw] ?? raw
  return mapped === 'TIMESTAMP' || mapped === 'TAG' || mapped === 'FIELD' ? mapped : undefined
}

/** Parse the records returned by `DESC "<table>"` or information_schema.columns. */
export function parseDescColumns(records: RecordsType | undefined): ColumnSchema[] {
  if (!records) return []
  const schemas = records.schema?.column_schemas || []
  const nameIndex = findColumnIndex(schemas, ['Column', 'column_name'])
  const dataTypeIndex = findColumnIndex(schemas, ['Type', 'greptime_data_type', 'data_type'])
  const semanticIndex = findColumnIndex(schemas, ['Semantic Type', 'semantic_type'])
  const nullableIndex = findColumnIndex(schemas, ['Null', 'is_nullable'])

  if (nameIndex < 0) return []
  return (records.rows || [])
    .map((row): ColumnSchema | null => {
      const name = row[nameIndex] === undefined ? '' : String(row[nameIndex])
      if (!name) return null
      return {
        name,
        dataType: dataTypeIndex < 0 ? '' : String(row[dataTypeIndex] ?? ''),
        semanticType: semanticIndex < 0 ? undefined : normalizeSemanticType(row[semanticIndex]),
        nullable: nullableIndex < 0 ? true : parseNullable(row[nullableIndex]),
      }
    })
    .filter((column): column is ColumnSchema => column !== null)
}

/** The first TIMESTAMP-role column is the table's designated time index. */
export function timeIndexFromColumns(columns: ColumnSchema[]): string | undefined {
  return columns.find((column) => column.semanticType === 'TIMESTAMP')?.name
}

export function createTableSchema(identity: TableIdentity, columns: ColumnSchema[]): TableSchema {
  return {
    database: identity.database,
    table: identity.table,
    columns,
    timeIndex: timeIndexFromColumns(columns),
  }
}
