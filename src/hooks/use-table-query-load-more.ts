import type { ResultType } from '@/store/modules/code-run/types'
import { buildScrollPagingLoadMoreSql } from '@/utils/table-query-paging'
import { isRowBeyondCursor } from '@/utils/time-keyset'

/**
 * Append the next time-keyset page onto a Table Query result.
 * Time-only cursor (no TAG composite) — mutates `result.records` / `result.paging`.
 */
export default async function loadMoreTableQueryResult(result: ResultType): Promise<void> {
  const { paging } = result
  if (!paging?.scrollPaging || !paging.hasMore || paging.loadingMore) {
    return
  }
  const schemas = result.records?.schema?.column_schemas || []
  const rows = result.records?.rows || []
  if (!schemas.length || !rows.length) {
    paging.hasMore = false
    return
  }

  const tsIndex = schemas.findIndex((col) => col.name === paging.tsColumnName)
  if (tsIndex < 0) {
    paging.hasMore = false
    return
  }

  const names = schemas.map((col) => col.name)
  const toRecord = (row: unknown[]): Record<string, unknown> => {
    const record: Record<string, unknown> = {}
    names.forEach((name, index) => {
      record[name] = row[index]
    })
    return record
  }

  const older = paging.orderBy !== 'ASC'
  const cursorRow = toRecord(older ? rows[rows.length - 1] : rows[0])
  const pageDirection = older ? 'older' : 'newer'

  let pageSql = ''
  try {
    pageSql = buildScrollPagingLoadMoreSql(paging, cursorRow)
  } catch (error) {
    console.error('Failed to build Table Query load-more SQL:', error)
    paging.hasMore = false
    return
  }

  paging.loadingMore = true
  try {
    const { default: editorAPI } = await import('@/api/editor')
    const response = await editorAPI.runSQL(pageSql)
    const records = response?.output?.[0]?.records
    const pageRaw: unknown[][] = records?.rows || []
    const appended = pageRaw
      .map((row) => toRecord(row))
      .filter((row) => isRowBeyondCursor(row, cursorRow, paging.tsColumnName, pageDirection))

    if (appended.length) {
      const nextRows = appended.map((record) => names.map((name) => record[name]))
      result.records = {
        ...result.records,
        rows: [...rows, ...nextRows] as typeof rows,
      }
    }

    paging.hasMore = appended.length > 0 && appended.length >= paging.pageSize
  } catch (error) {
    console.error('Table Query load-more failed:', error)
  } finally {
    paging.loadingMore = false
  }
}
