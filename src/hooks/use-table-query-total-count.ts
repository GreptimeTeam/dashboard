import type { ResultType } from '@/store/modules/code-run/types'
import { buildCountSqlFromSelect } from '@/utils/table-query-paging'

function parseCountValue(value: unknown): number | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'bigint') {
    const asNumber = Number(value)
    return Number.isSafeInteger(asNumber) ? asNumber : null
  }
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * Exact COUNT(*) for a scroll-paged Table Query result.
 * Call with the reactive result already in the session array so UI updates.
 * Mutates by replacing `result.paging` (nested assign on a raw object would not re-render).
 */
export default async function fetchTableQueryTotalCount(result: ResultType): Promise<void> {
  const { paging } = result
  if (!paging?.scrollPaging || !paging.baseSql) {
    return
  }

  result.paging = {
    ...paging,
    countingTotal: true,
    totalRowCount: null,
  }

  try {
    const countSql = buildCountSqlFromSelect(paging.baseSql)
    const { default: editorAPI } = await import('@/api/editor')
    const response = await editorAPI.runSQL(countSql)
    const value = response?.output?.[0]?.records?.rows?.[0]?.[0]
    const total = parseCountValue(value)
    if (!result.paging) return
    result.paging = {
      ...result.paging,
      totalRowCount: total,
      countingTotal: false,
    }
  } catch (error) {
    console.error('Table Query total COUNT(*) failed:', error)
    if (!result.paging) return
    result.paging = {
      ...result.paging,
      totalRowCount: null,
      countingTotal: false,
    }
  }
}
