import { computed, reactive, watch } from 'vue'
import type { ChartFormType, ResultType, SchemaType } from '@/store/modules/code-run/types'
import { dateTypes, numberTypes } from '@/constants/column-types'

export function canChartResult(data: ResultType) {
  const columns = data.records?.schema?.column_schemas
  return Boolean(
    data.records?.rows?.length &&
      columns?.some((c) => dateTypes.includes(c.data_type)) &&
      columns.some((c) => numberTypes.includes(c.data_type))
  )
}

export default function useDataChart(props: { data: ResultType; defaultChartForm: ChartFormType }) {
  const chartForm = reactive<ChartFormType>({
    chartType: 'line',
    selectedYTypes: [],
    groupBySelectedTypes: [],
    xAxisType: {} as SchemaType,
  })
  const columns = computed(() => props.data.records?.schema?.column_schemas ?? [])
  const yOptions = computed(() => columns.value.filter((c) => numberTypes.includes(c.data_type)).map((c) => c.name))
  const groupByOptions = computed(() => columns.value.filter((c) => c.data_type === 'String'))
  const xOptions = computed(() => columns.value.filter((c) => dateTypes.includes(c.data_type)))
  const hasChart = computed(() => canChartResult(props.data))

  watch(
    columns,
    () => {
      const defaults = props.defaultChartForm
      const selected = defaults.selectedYTypes?.filter((name) => yOptions.value.includes(name))
      chartForm.chartType = defaults.chartType || 'line'
      chartForm.selectedYTypes = selected?.length ? selected : yOptions.value.slice(0, 1)
      chartForm.xAxisType = xOptions.value.find((c) => c.name === defaults.xAxisType?.name) ?? xOptions.value[0]
      const groups = groupByOptions.value.map((c) => c.name)
      chartForm.groupBySelectedTypes = defaults.groupBySelectedTypes?.length
        ? defaults.groupBySelectedTypes.filter((name) => groups.includes(name))
        : groups
    },
    { immediate: true }
  )

  return { chartForm, yOptions, groupByOptions, hasChart, xOptions }
}
