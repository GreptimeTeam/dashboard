import editorAPI from '@/api/editor'
import type { PagingSchemaColumn } from './table-query-paging'
import { parseDescColumns } from './table-schema'

/** The caller supplies a validated, quoted or bare table reference. */
export default async function lookupTableQuerySchema(
  table: string,
  database: string,
  signal: AbortSignal,
  timeout?: number
): Promise<PagingSchemaColumn[]> {
  const response = await editorAPI.runSQL(`DESC ${table}`, database, { signal, timeout, suppressErrorToast: true })
  return parseDescColumns(response.output[0]?.records).map(
    ({ name, dataType, semanticType, nullable }): PagingSchemaColumn => ({
      name,
      dataType,
      semanticType,
      nullable,
    })
  )
}
