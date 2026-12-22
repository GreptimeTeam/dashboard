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
    timezone: () => 'UTC',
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
it('maps all rows immediately and reuses them when another page arrives', () => {
  const convert = vi.fn((row: unknown[]) => ({ ts: row[0] }))
  const map = createResultRowsMapper(convert)
  const result: ResultType = {
    type: 'sql',
    key: 0,
    dimensionsAndXName: { dimensions: [], xAxis: '' },
    records: { schema: { column_schemas: [] }, rows: [[1], [2]] as unknown as RecordsType['rows'] },
  }
  const first = map(result)
  expect(map(result)).toBe(first)
  expect(first).toEqual([{ ts: 1 }, { ts: 2 }])
  result.records.rows = [...result.records.rows, [3]] as RecordsType['rows']
  const more = map(result)
  expect(more[0]).toBe(first[0])
  expect(convert).toHaveBeenCalledTimes(3)
})

it('refreshes native time cells after changing the timezone or toggling raw values', async () => {
  const timezone = shallowRef('UTC')
  const formatted = shallowRef(true)
  const { displayData } = useDisplayRows({
    source: shallowRef([{ ts: 1 }]),
    fields: shallowRef({ columns: [], tsColumn: { name: 'ts' }, displayedColumns: [], linkColumn: '' }),
    hasMore: () => false,
    paginated: () => false,
    formatted: () => formatted.value,
    timezone: () => timezone.value,
    columnMode: () => 'separate',
    formatTsDisplay: (value, _, format) => (format ? `${timezone.value}/${value}` : String(value)),
  })
  expect(displayData.value[0].ts).toBe('UTC/1')
  timezone.value = 'Asia/Tokyo'
  await nextTick()
  expect(displayData.value[0].ts).toBe('Asia/Tokyo/1')
  formatted.value = false
  await nextTick()
  expect(displayData.value[0].ts).toBe('1')
})
