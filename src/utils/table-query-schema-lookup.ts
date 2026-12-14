import useDataBaseStore from '@/store/modules/database'
import useTableSchemaStore from '@/store/modules/table-schema'
import { parseTable } from '@/views/dashboard/logs/query/until'

/** Sidebar time index for the primary table in `sql` (best-effort). */
export default function lookupTimeIndexForSql(sql: string): string | null {
  try {
    const table = parseTable(sql)
    if (!table) return null
    const store = useDataBaseStore()
    const node = store.originTablesTree.find((item) => item.title === table)
    if (node?.timeIndexName && node.timeIndexName !== '%TIMESTAMP%') {
      return node.timeIndexName
    }
  } catch {
    // ignore outside Pinia
  }
  return null
}

/**
 * Time index from the cached / fetched table schema when the sidebar has not
 * loaded columns yet. Needed before the first query so `SELECT * FROM t`
 * still gets a page LIMIT + keyset ordering.
 */
export async function lookupTimeIndexForSqlAsync(sql: string): Promise<string | null> {
  const sidebar = lookupTimeIndexForSql(sql)
  if (sidebar) return sidebar
  try {
    const table = parseTable(sql)
    if (!table) return null
    const columns = await useTableSchemaStore().ensureTableSchema(table)
    const timestampColumn =
      columns.find((column) => (column.semantic_type || '').toUpperCase() === 'TIMESTAMP') ||
      columns.find((column) => /timestamp/i.test(column.data_type || ''))
    return timestampColumn?.name || null
  } catch {
    return null
  }
}
