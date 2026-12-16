import { describe, expect, it, vi } from 'vitest'
import { fetchLogsRows, type LogsRowsResult } from '@/observability/adapters/logs'
import type { DrilldownContext } from '@/observability/context'
import useDrilldownLogsTable from './use-drilldown-logs-table'

vi.mock('@/observability/adapters/logs', () => ({ fetchLogsRows: vi.fn() }))
vi.mock('@/observability/use-signal-query', () => ({ default: vi.fn() }))

function page(timestamp: number): LogsRowsResult {
  const tsColumn = { name: 'ts', data_type: 'TimestampMillisecond' }
  return {
    columns: [
      { ...tsColumn, title: 'ts' },
      { name: 'msg', title: 'msg', data_type: 'String' },
    ],
    data: [{ ts: timestamp }],
    tsColumn,
    tsColumnName: 'ts',
    hasMore: true,
  }
}

async function setup() {
  const ctx = {
    semantics: { logs: { table: { value: 'logs' }, fieldMap: { value: { time: 'ts' } } } },
    query: { unixTimeRange: () => [] },
  } as unknown as DrilldownContext
  const onSchemaChange = vi.fn()
  const table = useDrilldownLogsTable(ctx, { onSchemaChange })
  vi.mocked(fetchLogsRows).mockResolvedValueOnce(page(2))
  await table.load()
  return { ...table, onSchemaChange }
}

describe('drilldown log pagination', () => {
  it('keeps column references while appending rows', async () => {
    const table = await setup()
    const columns = table.tableColumns.value
    const displayed = table.displayedColumns.value
    const ts = table.tsColumn.value
    vi.mocked(fetchLogsRows).mockResolvedValueOnce(page(1))
    await table.loadMore()
    expect(table.tableColumns.value).toBe(columns)
    expect(table.displayedColumns.value).toBe(displayed)
    expect(table.tsColumn.value).toBe(ts)
    expect(table.tableData.value).toEqual([{ ts: 2 }, { ts: 1 }])
  })

  it('stops before mixing incompatible rows and allows a fresh query', async () => {
    const table = await setup()
    const changed = page(1)
    changed.columns[1].data_type = 'Int64'
    vi.mocked(fetchLogsRows).mockResolvedValueOnce(changed)
    await table.loadMore()
    expect(table.tableData.value).toEqual([{ ts: 2 }])
    expect(table.hasMore.value).toBe(false)
    expect(table.onSchemaChange).toHaveBeenCalledTimes(1)
    vi.mocked(fetchLogsRows).mockResolvedValueOnce(changed)
    await table.load()
    expect(table.tableColumns.value[1].data_type).toBe('Int64')
    expect(table.hasMore.value).toBe(true)
  })

  it('ignores an old page after a refresh', async () => {
    const table = await setup()
    let resolvePage!: (rows: LogsRowsResult) => void
    vi.mocked(fetchLogsRows).mockReturnValueOnce(
      new Promise<LogsRowsResult>((resolve) => {
        resolvePage = resolve
      })
    )
    const pending = table.loadMore()
    vi.mocked(fetchLogsRows).mockResolvedValueOnce(page(3))
    await table.load()
    resolvePage(page(1))
    await pending
    expect(table.tableData.value).toEqual([{ ts: 3 }])
  })

  it('shows the matching total without delaying the first page', async () => {
    const ctx = {
      semantics: { logs: { table: { value: 'logs' }, fieldMap: { value: { time: 'ts' } } } },
      query: { unixTimeRange: () => [] },
    } as unknown as DrilldownContext
    const table = useDrilldownLogsTable(ctx)
    let resolveTotal!: (total: string | undefined) => void
    const result = page(2)
    result.fetchTotal = vi.fn(
      () =>
        new Promise<string | undefined>((resolve) => {
          resolveTotal = resolve
        })
    )
    vi.mocked(fetchLogsRows).mockResolvedValueOnce(result)
    await table.load()
    expect(table.tableData.value).toEqual([{ ts: 2 }])
    expect(table.totalRows.value).toBeNull()
    resolveTotal('42')
    await Promise.resolve()
    await Promise.resolve()
    expect(table.totalRows.value).toBe('42')
  })

  it('uses the short page length as the total when no further page exists', async () => {
    const ctx = {
      semantics: { logs: { table: { value: 'logs' }, fieldMap: { value: { time: 'ts' } } } },
      query: { unixTimeRange: () => [] },
    } as unknown as DrilldownContext
    const table = useDrilldownLogsTable(ctx)
    const result = page(2)
    result.hasMore = false
    const fetchTotal = vi.fn()
    result.fetchTotal = fetchTotal
    vi.mocked(fetchLogsRows).mockResolvedValueOnce(result)
    await table.load()
    expect(table.totalRows.value).toBe('1')
    expect(fetchTotal).not.toHaveBeenCalled()
  })
})
