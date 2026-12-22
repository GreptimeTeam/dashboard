import { expect, it, vi } from 'vitest'
import { computed, nextTick, shallowRef } from 'vue'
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
    formatKey: shallowRef('UTC'),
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
  const source = shallowRef([{ ts: 1 }])
  const formatKey = computed(() => (formatted.value ? timezone.value : null))
  const { displayData, displayDataAppended } = useDisplayRows({
    source,
    fields: shallowRef({ columns: [], tsColumn: { name: 'ts' }, displayedColumns: [], linkColumn: '' }),
    hasMore: () => true,
    paginated: () => false,
    formatKey,
    columnMode: () => 'separate',
    formatTsDisplay: (value) => (formatted.value ? `${timezone.value}/${value}` : String(value)),
  })
  expect(displayData.value[0].ts).toBe('UTC/1')
  timezone.value = 'Asia/Tokyo'
  source.value = [...source.value, { ts: 2 }]
  await nextTick()
  expect(displayDataAppended.value).toBe(false)
  expect(displayData.value.map((row) => row.ts)).toEqual(['Asia/Tokyo/1', 'Asia/Tokyo/2'])
  formatted.value = false
  await nextTick()
  const first = displayData.value[0]
  expect(first.ts).toBe('1')
  timezone.value = 'UTC'
  source.value = [...source.value, { ts: 3 }]
  await nextTick()
  expect(displayDataAppended.value).toBe(true)
  expect(displayData.value[0]).toBe(first)
  formatted.value = true
  await nextTick()
  expect(displayData.value.map((row) => row.ts)).toEqual(['UTC/1', 'UTC/2', 'UTC/3'])
})
