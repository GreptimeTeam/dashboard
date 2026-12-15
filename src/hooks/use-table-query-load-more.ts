import editorAPI from '@/api/editor'
import type { ResultType } from '@/store/modules/code-run/types'
import { buildScrollPagingLoadMoreSql, MAX_BOUNDARY_ROWS, sameCursor } from '@/utils/table-query-paging'
import { DEFAULT_SCROLL_PAGE_SIZE } from '@/utils/time-keyset'

const pageRequests = new WeakMap<ResultType, AbortController>()
const countRequests = new WeakMap<ResultType, AbortController>()

function runResultSql(result: ResultType, sql: string, signal: AbortSignal) {
  return editorAPI.runSQL(sql, result.database, {
    signal,
    headers: result.timezone ? { 'x-greptime-timezone': result.timezone } : undefined,
    suppressErrorToast: true,
  })
}

export function cancelTableQueryRequests(result: ResultType) {
  pageRequests.get(result)?.abort()
  countRequests.get(result)?.abort()
}

export async function fetchTableQueryTotal(result: ResultType): Promise<void> {
  const { paging } = result
  if (paging?.mode !== 'time' || paging.totalRows !== undefined || countRequests.has(result)) return

  const controller = new AbortController()
  countRequests.set(result, controller)
  try {
    const response = await runResultSql(result, paging.plan.countSql, controller.signal)
    const rows: unknown[][] = response.output[0]?.records?.rows ?? []
    const value = rows[0]?.[0]
    const isExactInteger =
      typeof value === 'bigint' ||
      (typeof value === 'number' && Number.isSafeInteger(value)) ||
      (typeof value === 'string' && /^\d+$/.test(value))
    const total = isExactInteger ? BigInt(value) : null
    if (!controller.signal.aborted) {
      paging.totalRows = total !== null && total >= 0n ? total : null
    }
  } catch {
    if (!controller.signal.aborted) paging.totalRows = null
  } finally {
    countRequests.delete(result)
  }
}

export default async function loadMoreTableQueryResult(result: ResultType): Promise<void> {
  const { paging, records } = result
  if (!paging?.hasMore) return

  if (paging.mode === 'client') {
    paging.visibleRows += DEFAULT_SCROLL_PAGE_SIZE
    paging.hasMore = paging.visibleRows < records.rows.length
    return
  }
  if (paging.loadingMore) return

  const cursor = records.rows[records.rows.length - 1]
  const { plan, indexes } = paging
  const controller = new AbortController()
  pageRequests.set(result, controller)
  paging.loadingMore = true
  paging.failed = false
  try {
    const sql = buildScrollPagingLoadMoreSql(plan, cursor, indexes)
    const fetchRows = async (query: string) => {
      const response = await runResultSql(result, query, controller.signal)
      const page = response.output[0]?.records
      const names = records.schema.column_schemas
      if (
        !page ||
        page.schema.column_schemas.length !== names.length ||
        names.some(({ name, data_type: type }, index) => {
          const column = page.schema.column_schemas[index]
          return column.name !== name || column.data_type !== type
        })
      ) {
        throw new Error('The query result schema changed between pages')
      }
      return page.rows
    }

    // The lookahead tells us when the LIMIT cut through equal sort keys.
    // Fetch that entire group and replace the partial group before crossing it.
    const [next, boundary] = await Promise.all([
      fetchRows(sql.next),
      paging.splitBoundary ? fetchRows(sql.boundary) : Promise.resolve(null),
    ])
    if (controller.signal.aborted) return

    let end = records.rows.length
    if (boundary) {
      while (end > 0 && sameCursor(records.rows[end - 1], cursor, indexes)) end -= 1
    }
    // Never advance past an incomplete tie. A finer ORDER BY is needed to continue.
    const overflow = !!boundary && boundary.length > MAX_BOUNDARY_ROWS
    const hasMore = !overflow && next.length > plan.pageSize
    if (overflow) result.limitNotice = 'boundary'
    result.records = {
      ...records,
      rows: [
        ...records.rows.slice(0, end),
        ...(boundary?.slice(0, MAX_BOUNDARY_ROWS) ?? []),
        ...(overflow ? [] : next.slice(0, plan.pageSize)),
      ],
    }
    paging.hasMore = hasMore
    paging.splitBoundary = hasMore && sameCursor(next[plan.pageSize - 1], next[plan.pageSize], indexes)
  } catch (error) {
    if (!controller.signal.aborted) {
      controller.abort()
      paging.failed = true
      console.error('Table Query load-more failed:', error)
    }
  } finally {
    pageRequests.delete(result)
    paging.loadingMore = false
  }
}
