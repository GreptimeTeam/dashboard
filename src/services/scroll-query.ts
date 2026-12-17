import editorAPI from '@/api/editor'
import { parseSqlStatements } from '@/utils/sql'
import type { RecordsType, ResultType } from '@/store/modules/code-run/types'
import {
  cursorIndexes,
  type TimePagingPlan,
  type PagingSchemaColumn,
  parseTimePagingSelect,
  selectLimitOffset,
  sameCursor,
  shapeScrollPagingSql,
} from '@/utils/table-query-paging'
import { DEFAULT_SCROLL_PAGE_SIZE } from '@/utils/time-keyset'
import lookupTableQuerySchema from '@/utils/table-query-schema-lookup'

type ScrollQuery = {
  execSql: string
  statements: ReturnType<typeof parseSqlStatements>
  schema?: PagingSchemaColumn[]
  plan?: TimePagingPlan
  previewLimits: Map<number, number>
}

async function prepareTimePage(
  query: ScrollQuery,
  select: NonNullable<ReturnType<typeof parseTimePagingSelect>>,
  database: string,
  signal: AbortSignal,
  pageSize: number
) {
  try {
    query.schema = []
    const schema = await lookupTableQuerySchema(select.table, database, signal)
    query.schema = schema
    let clock: string | undefined
    if (select.clockRanges.length && schema.length) {
      const response = await editorAPI.runSQL('SELECT CAST(CAST(NOW() AS TIMESTAMP(9)) AS BIGINT)', database, {
        signal,
        suppressErrorToast: true,
      })
      const rows: unknown[][] = response.output[0]?.records?.rows ?? []
      clock = String(rows[0]?.[0] ?? '')
    }
    return shapeScrollPagingSql(select, schema, clock, pageSize)
  } catch {
    return null
  }
}

/**
 * Table Query applies automatic limits only to execSql (the request shown in Log).
 * Keep the original statements for the editor, history and reruns.
 *
 * - An explicit outer LIMIT or FETCH wins, even when it exceeds the preview limit.
 * - A single SELECT with a validated time cursor fetches 1,000 rows per page by
 *   default. Scrolling requests the next page using the last visible cursor.
 * - Other eligible SELECTs get a one-shot preview of up to 10,000 rows each,
 *   including Run All statements and queries whose schema lookup failed.
 *   Logs and Traces pass their own preview limit.
 *
 * Both paths request one extra row. It signals another page or a truncated
 * preview, so an exact match at the limit never triggers a false positive.
 */
export async function prepareScrollQuery(
  sql: string,
  database: string,
  signal: AbortSignal,
  { pageSize = DEFAULT_SCROLL_PAGE_SIZE, previewLimit = 10_000 }: { pageSize?: number; previewLimit?: number } = {}
): Promise<ScrollQuery> {
  const statements = parseSqlStatements(sql)
  const query: ScrollQuery = { execSql: sql, statements, previewLimits: new Map() }
  // Batches may create tables or switch databases. Never probe them in advance.
  const select = statements.length === 1 && parseTimePagingSelect(statements[0].text)
  if (select) {
    const page = await prepareTimePage(query, select, database, signal, pageSize)
    if (page) return { ...query, ...page }
  }
  // Work backwards to preserve source offsets, separators and comments.
  for (let index = statements.length - 1; index >= 0; index -= 1) {
    const statement = statements[index]
    const offset = selectLimitOffset(statement.text)
    if (offset !== null) {
      const at = statement.start + offset
      const space = offset < statement.text.length && statement.text[offset] !== ';' ? ' ' : ''
      query.execSql = `${query.execSql.slice(0, at)}\nLIMIT ${previewLimit + 1}${space}${query.execSql.slice(at)}`
      query.previewLimits.set(index, previewLimit)
    }
  }
  return query
}

export function readFirstPage(
  query: ScrollQuery,
  records: RecordsType,
  index = 0
): Pick<ResultType, 'records' | 'paging' | 'limitNotice'> {
  const { plan } = query
  const { rows } = records
  if (plan) {
    const indexes = cursorIndexes(
      plan,
      records.schema.column_schemas.map(({ name }) => name)
    )
    const hasMore = rows.length > plan.pageSize
    if (hasMore && indexes.some((i) => i < 0)) {
      return { records: { ...records, rows: rows.slice(0, plan.pageSize) }, limitNotice: 'preview' }
    }
    return {
      records: { ...records, rows: rows.slice(0, plan.pageSize) },
      paging: {
        mode: 'time',
        plan,
        indexes,
        hasMore,
        splitBoundary: hasMore && sameCursor(rows[plan.pageSize - 1], rows[plan.pageSize], indexes),
        totalRows: hasMore ? undefined : BigInt(rows.length),
      },
    }
  }
  // Give the virtual table the whole preview without a load-more cursor.
  // Only trim the lookahead row for statements we limited ourselves.
  const limit = query.previewLimits.get(index)
  if (limit === undefined || rows.length <= limit) return { records }
  return { records: { ...records, rows: rows.slice(0, limit) }, limitNotice: 'preview' }
}
