import { shallowRef, watch, type Ref } from 'vue'
import { buildDisplayRows, type CellTextOf } from '../utils/table-data'
import type { TableData, LogsTableFieldsInput, LogsColumnMode } from '../types'

export default function useDisplayRows(options: {
  source: Ref<TableData[]>
  fields: Ref<LogsTableFieldsInput>
  columnMode: () => LogsColumnMode
  paginated: () => boolean
  hasMore: () => boolean
  formatted: () => boolean
  timezone: () => string
  formatTsDisplay: (...args: [...Parameters<CellTextOf>, boolean]) => string
}) {
  const displayData = shallowRef<TableData[]>([])
  const displayDataAppended = shallowRef(false)
  watch(
    () =>
      [
        options.source.value,
        options.hasMore(),
        options.paginated(),
        options.fields.value,
        options.columnMode(),
        options.formatted(),
        options.formatted() ? options.timezone() : undefined,
      ] as const,
    ([source, hasMore, paginated, fields, columnMode, formatted, timezone], previous) => {
      let from = 0
      if (
        previous &&
        !paginated &&
        !previous[2] &&
        (hasMore || previous[1]) &&
        fields === previous[3] &&
        columnMode === previous[4] &&
        formatted === previous[5] &&
        timezone === previous[6] &&
        source.length > previous[0].length
      ) {
        const old = previous[0]
        while (from < old.length && old[from] === source[from]) from += 1
      }
      const tail = buildDisplayRows({
        ...fields,
        data: from ? source.slice(from) : source,
        columnMode,
        startIndex: from,
        textOf: (value, column) => options.formatTsDisplay(value, column, formatted),
      })
      displayDataAppended.value = from > 0
      displayData.value = from ? displayData.value.slice(0, from).concat(tail) : tail
    },
    { immediate: true }
  )
  return { displayData, displayDataAppended }
}
