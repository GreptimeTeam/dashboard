import editorAPI from '@/api/editor'
import { parseSqlStatements } from '@/utils/sql'
import type { RecordsType, ResultType } from '@/store/modules/code-run/types'
import {
  cursorIndexes,
  MAX_PREVIEW_ROWS,
  type TimePagingPlan,
  type PagingSchemaColumn,
  isUnboundedSelect,
  parseTimePagingSelect,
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
  capped: Set<number>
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

export async function prepareScrollQuery(
  sql: string,
  database: string,
  signal: AbortSignal,
  pageSize = DEFAULT_SCROLL_PAGE_SIZE
): Promise<ScrollQuery> {
  const statements = parseSqlStatements(sql)
  const query: ScrollQuery = { execSql: sql, statements, capped: new Set() }
  const selects = statements.map((statement) => parseTimePagingSelect(statement.text))
  // Batches may create tables or switch databases. Never probe them in advance.
  if (selects.length === 1 && selects[0]) {
    const page = await prepareTimePage(query, selects[0], database, signal, pageSize)
    if (page) return { ...query, ...page }
  }
  // Work backwards to preserve source offsets, separators and comments.
  for (let index = statements.length - 1; index >= 0; index -= 1) {
    const statement = statements[index]
    if (selects[index]) {
      const at = statement.end + (statement.text.endsWith(';') ? 0 : 1)
      query.execSql = `${query.execSql.slice(0, at)}\nLIMIT ${MAX_PREVIEW_ROWS + 1}${query.execSql.slice(at)}`
      query.capped.add(index)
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
  if (!isUnboundedSelect(query.statements[index]?.text ?? '')) return { records }
  const truncated = query.capped.has(index) && rows.length > MAX_PREVIEW_ROWS
  const clientRecords = truncated ? { ...records, rows: rows.slice(0, MAX_PREVIEW_ROWS) } : records
  return {
    records: clientRecords,
    limitNotice: truncated ? 'preview' : undefined,
    paging: {
      mode: 'client',
      visibleRows: DEFAULT_SCROLL_PAGE_SIZE,
      hasMore: clientRecords.rows.length > DEFAULT_SCROLL_PAGE_SIZE,
    },
  }
}
