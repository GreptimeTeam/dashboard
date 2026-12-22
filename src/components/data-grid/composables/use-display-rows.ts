import { shallowRef, watch, type Ref } from 'vue'
import { buildDisplayRows, type CellTextOf } from '../utils/table-data'
import type { TableData, LogsTableFieldsInput, LogsColumnMode } from '../types'

export default function useDisplayRows(options: {
  source: Ref<TableData[]>
  fields: Ref<LogsTableFieldsInput>
  columnMode: () => LogsColumnMode
  paginated: () => boolean
  hasMore: () => boolean
  formatKey: Readonly<Ref<string | null>>
  formatTsDisplay: CellTextOf
}) {
  const displayData = shallowRef<TableData[]>([])
  const displayDataAppended = shallowRef(false)
  watch(
    () => ({
      source: options.source.value,
      hasMore: options.hasMore(),
      paginated: options.paginated(),
      fields: options.fields.value,
      columnMode: options.columnMode(),
      formatKey: options.formatKey.value,
    }),
    ({ source, hasMore, paginated, fields, columnMode, formatKey }, previous) => {
      let from = 0
      if (
        previous &&
        !paginated &&
        !previous.paginated &&
        (hasMore || previous.hasMore) &&
        fields === previous.fields &&
        columnMode === previous.columnMode &&
        formatKey === previous.formatKey &&
        source.length > previous.source.length
      ) {
        const old = previous.source
        while (from < old.length && old[from] === source[from]) from += 1
      }
      const tail = buildDisplayRows({
        ...fields,
        data: from ? source.slice(from) : source,
        columnMode,
        startIndex: from,
        textOf: options.formatTsDisplay,
      })
      displayDataAppended.value = from > 0
      displayData.value = from ? displayData.value.slice(0, from).concat(tail) : tail
    },
    { immediate: true }
  )
  return { displayData, displayDataAppended }
}
