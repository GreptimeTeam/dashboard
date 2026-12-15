import editorAPI from '@/api/editor'
import type { PagingSchemaColumn } from './table-query-paging'

/** The caller supplies a table reference validated by parseTimePagingSelect. */
export default async function lookupTableQuerySchema(
  table: string,
  database: string,
  signal: AbortSignal
): Promise<PagingSchemaColumn[]> {
  const response = await editorAPI.runSQL(`DESC ${table}`, database, { signal, suppressErrorToast: true })
  const records = response.output[0]?.records
  const names = records?.schema.column_schemas.map(({ name }) => name) ?? []
  const column = names.indexOf('Column')
  const type = names.indexOf('Type')
  const nullable = names.indexOf('Null')
  if (column < 0 || type < 0) return []
  return (records?.rows ?? []).map((row) => ({
    name: String(row[column]),
    dataType: String(row[type]),
    nullable: nullable < 0 || String(row[nullable]).toUpperCase() !== 'NO',
  }))
}
