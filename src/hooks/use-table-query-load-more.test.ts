import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecordsType, ResultType } from '@/store/modules/code-run/types'
import { parseTimePagingSelect, shapeScrollPagingSql } from '@/utils/table-query-paging'
import loadMore, { cancelTableQueryRequests, fetchTableQueryTotal } from './use-table-query-load-more'

const { runSQL } = vi.hoisted(() => ({ runSQL: vi.fn() }))
vi.mock('@/api/editor', () => ({ default: { runSQL } }))

const schema = {
  column_schemas: [
    { name: 'ts', data_type: 'TimestampMillisecond' },
    { name: 'body', data_type: 'String' },
  ],
}
const rows = (data: unknown[][]) => ({ output: [{ records: { schema, rows: data } }] })

function makeResult(initial: unknown[][], order: 'ASC' | 'DESC', splitBoundary = false): ResultType {
  const select = parseTimePagingSelect(`SELECT * FROM t ORDER BY ts ${order}`)
  if (!select) throw new Error(order)
  const page = shapeScrollPagingSql(
    select,
    [{ name: 'ts', dataType: 'TimestampMillisecond', nullable: false }],
    undefined,
    2
  )
  if (!page) throw new Error(order)
  const { plan } = page
  return {
    key: 0,
    type: 'sql',
    database: 'first_db',
    timezone: 'Asia/Shanghai',
    records: { schema, rows: initial as RecordsType['rows'] },
    dimensionsAndXName: { dimensions: [], xAxis: 'ts' },
    paging: { mode: 'time', plan, indexes: [0], hasMore: true, splitBoundary },
  }
}

beforeEach(() => runSQL.mockReset())

describe('Table Query matching total', () => {
  it('counts once in the original database and leaves an in-flight page in control of loading', async () => {
    const result = makeResult(
      [
        [4, 'a'],
        [3, 'b'],
      ],
      'DESC'
    )
    let finishPage!: (value: ReturnType<typeof rows>) => void
    runSQL.mockResolvedValueOnce(rows([['9007199254740993']])).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPage = resolve
        })
    )

    const count = fetchTableQueryTotal(result)
    const page = loadMore(result)
    await count
    expect(runSQL).toHaveBeenNthCalledWith(
      1,
      'SELECT COUNT(*) FROM t',
      'first_db',
      expect.objectContaining({ headers: { 'x-greptime-timezone': 'Asia/Shanghai' } })
    )
    expect(result.paging).toMatchObject({ totalRows: 9007199254740993n, loadingMore: true })

    finishPage(rows([[2, 'c']]))
    await page
    await fetchTableQueryTotal(result)
    expect(runSQL).toHaveBeenCalledTimes(2)
    expect(result.records.rows).toHaveLength(3)
    expect(result.paging).toMatchObject({ totalRows: 9007199254740993n, hasMore: false, loadingMore: false })
  })

  it('aborts the count when its result is discarded and ignores a late response', async () => {
    const result = makeResult(
      [
        [4, 'a'],
        [3, 'b'],
      ],
      'DESC'
    )
    let finishCount!: (value: ReturnType<typeof rows>) => void
    runSQL.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCount = resolve
        })
    )
    const count = fetchTableQueryTotal(result)
    cancelTableQueryRequests(result)
    expect(runSQL.mock.calls[0][2].signal.aborted).toBe(true)
    finishCount(rows([[50]]))
    await count
    expect(result.paging).toMatchObject({ hasMore: true })
    expect(result.paging).not.toHaveProperty('totalRows')
  })
})

describe('Table Query load more', () => {
  it('reveals client rows from the original result without making another query', async () => {
    const result = makeResult(
      Array.from({ length: 1002 }, (_, index) => [index, 'row']),
      'ASC'
    )
    result.paging = { mode: 'client', visibleRows: 1000, hasMore: true }
    await loadMore(result)
    expect(runSQL).not.toHaveBeenCalled()
    expect(result.paging.hasMore).toBe(false)
    expect(result.records.rows).toHaveLength(1002)
  })
  it('uses the last ASC row and continues in the database and timezone of the run', async () => {
    const result = makeResult(
      [
        [1, 'a'],
        [2, 'b'],
      ],
      'ASC'
    )
    runSQL.mockResolvedValueOnce(
      rows([
        [3, 'c'],
        [4, 'd'],
        [5, 'e'],
      ])
    )
    await loadMore(result)
    expect(runSQL).toHaveBeenCalledWith(
      expect.stringContaining('ts > CAST(2 AS TIMESTAMP(3))'),
      'first_db',
      expect.objectContaining({ headers: { 'x-greptime-timezone': 'Asia/Shanghai' } })
    )
    expect(result.records.rows).toEqual([
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
      [4, 'd'],
    ])
    expect(result.paging?.hasMore).toBe(true)
  })

  it('replaces the partial timestamp group, then appends the next page', async () => {
    const result = makeResult(
      [
        [4, 'a'],
        [3, 'b'],
      ],
      'DESC',
      true
    )
    runSQL.mockResolvedValueOnce(rows([[2, 'e']])).mockResolvedValueOnce(
      rows([
        [3, 'b'],
        [3, 'c'],
        [3, 'd'],
      ])
    )
    await loadMore(result)
    expect(runSQL.mock.calls[0][0]).toContain('ts < CAST(3 AS TIMESTAMP(3))')
    expect(runSQL.mock.calls[1][0]).toContain('ts = CAST(3 AS TIMESTAMP(3))')
    expect(runSQL.mock.calls[1][0]).toContain('LIMIT 10001')
    expect(result.records.rows).toEqual([
      [4, 'a'],
      [3, 'b'],
      [3, 'c'],
      [3, 'd'],
      [2, 'e'],
    ])
    expect(result.paging?.hasMore).toBe(false)
  })

  it('keeps the same cursor after a failed page and only advances on retry', async () => {
    const result = makeResult(
      [
        [4, 'a'],
        [3, 'b'],
      ],
      'DESC',
      true
    )
    const originalRows = result.records.rows
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      runSQL.mockResolvedValueOnce(rows([[2, 'e']])).mockRejectedValueOnce(new Error('request failed'))
      await loadMore(result)
      expect(result.records.rows).toBe(originalRows)
      expect(result.paging).toMatchObject({ hasMore: true, loadingMore: false, failed: true })

      runSQL.mockResolvedValueOnce(rows([[2, 'e']])).mockResolvedValueOnce(
        rows([
          [3, 'b'],
          [3, 'c'],
        ])
      )
      await loadMore(result)
      expect(runSQL.mock.calls[2][0]).toBe(runSQL.mock.calls[0][0])
      expect(result.records.rows).toEqual([
        [4, 'a'],
        [3, 'b'],
        [3, 'c'],
        [2, 'e'],
      ])
      expect(result.paging).toMatchObject({ hasMore: false, loadingMore: false, failed: false })
    } finally {
      log.mockRestore()
    }
  })
})

it('stops before crossing an incomplete group and drops the lookahead', async () => {
  const result = makeResult(
    [
      [4, 'a'],
      [3, 'b'],
    ],
    'DESC',
    true
  )
  runSQL
    .mockResolvedValueOnce(rows([[2, 'later']]))
    .mockResolvedValueOnce(rows(Array.from({ length: 10001 }, (_, i) => [3, i])))
  await loadMore(result)
  expect(result.records.rows).toHaveLength(10001)
  expect(result.records.rows.at(-1)).toEqual([3, 9999])
  expect(result.limitNotice).toBe('boundary')
  expect(result.paging?.hasMore).toBe(false)
})
