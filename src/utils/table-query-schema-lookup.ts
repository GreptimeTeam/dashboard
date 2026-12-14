import useDataBaseStore from '@/store/modules/database'
import { parseTable } from '@/views/dashboard/logs/query/until'

/** Sidebar time index for the primary table in `sql` (best-effort). */
export default function lookupTimeIndexForSql(sql: string): string | null {
  try {
    const table = parseTable(sql)
    if (!table) return null
    const store = useDataBaseStore()
    const node = store.originTablesTree.value.find((item) => item.title === table)
    if (node?.timeIndexName && node.timeIndexName !== '%TIMESTAMP%') {
      return node.timeIndexName
    }
  } catch {
    // ignore outside Pinia
  }
  return null
}
