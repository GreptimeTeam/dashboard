import { expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'
import type { ResultType, RecordsType } from '@/store/modules/code-run/types'
import { createResultRowsMapper } from '@/utils/table-normalizer'
import useDisplayRows from './use-display-rows'

it('reuses unchanged rows, including when a partial boundary is replaced on the final page', async () => {
  const source = shallowRef([{ ts: 1 }, { ts: 2 }])
  const formatTsDisplay = vi.fn((value: unknown) => String(value))
  const fields = shallowRef({
    columns: [],
    tsColumn: { name: 'ts', data_type: 'TimestampSecond' },
    displayedColumns: [],
    linkColumn: '',
  })
  const hasMore = shallowRef(true)
  const { displayData } = useDisplayRows({
    source,
    fields,
    hasMore: () => hasMore.value,
    paginated: () => false,
    formatted: () => true,
    columnMode: () => 'separate',
    formatTsDisplay,
  })
  const [first, second] = displayData.value
  source.value = [source.value[0], { ts: 2 }, { ts: 2 }, { ts: 3 }]
  hasMore.value = false
  await nextTick()
  expect(displayData.value[0]).toBe(first)
  expect(displayData.value[1]).not.toBe(second)
  expect(displayData.value.map((row) => row.__rowIndex)).toEqual([0, 1, 2, 3])
  expect(formatTsDisplay).toHaveBeenCalledTimes(5)
})
it('converts only newly revealed rows and caches unchanged tabs', () => {
  const convert = vi.fn((row: unknown[]) => ({ ts: row[0] }))
  const map = createResultRowsMapper(convert)
  const paging = { mode: 'client' as const, visibleRows: 1, hasMore: true }
  const result: ResultType = {
    type: 'sql',
    key: 0,
    dimensionsAndXName: { dimensions: [], xAxis: '' },
    paging,
    records: { schema: { column_schemas: [] }, rows: [[1], [2]] as unknown as RecordsType['rows'] },
  }
  const first = map(result)
  expect(map(result)).toBe(first)
  paging.visibleRows = 2
  const more = map(result)
  expect(more[0]).toBe(first[0])
  expect(convert).toHaveBeenCalledTimes(2)
})
