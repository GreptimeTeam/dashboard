import editorAPI from '@/api/editor'
import type { PagingSchemaColumn } from './table-query-paging'

/** The caller supplies a validated, quoted or bare table reference. */
export default async function lookupTableQuerySchema(
  table: string,
  database: string,
  signal: AbortSignal,
  timeout?: number
): Promise<PagingSchemaColumn[]> {
  const response = await editorAPI.runSQL(`DESC ${table}`, database, { signal, timeout, suppressErrorToast: true })
  const records = response.output[0]?.records
  const names = records?.schema.column_schemas.map(({ name }) => name) ?? []
  const column = names.indexOf('Column')
  const type = names.indexOf('Type')
  const semantic = names.indexOf('Semantic Type')
  const nullable = names.indexOf('Null')
  if (column < 0 || type < 0) return []
  return (records?.rows ?? []).map((row) => ({
    name: String(row[column]),
    dataType: String(row[type]),
    semanticType: semantic < 0 ? undefined : String(row[semantic]),
    nullable: nullable < 0 || String(row[nullable]).toUpperCase() !== 'NO',
  }))
}
