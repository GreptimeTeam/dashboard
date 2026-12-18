<template>
  <a-card v-if="hasChart" :bordered="false">
    <template v-if="hasHeader" #title>
      <a-space size="mini">
        <svg class="icon-18">
          <use href="#chart" />
        </svg>
        {{ $t('dashboard.chart') }}
      </a-space>
    </template>
    <a-spin style="width: 100%">
      <a-spin style="width: 100%" :loading="isChartLoading">
        <template #element>
          <a-space direction="vertical" :size="30">
            <a-space :size="10">
              <icon-exclamation-circle-fill class="warning-color" />
              <span class="loading-tip">
                {{ $tc('dashboard.chartLoadingTip', seriesCount, { count: seriesCount }) }}
              </span>
            </a-space>
            <a-button type="primary" @click="showChart">
              {{ $t('dashboard.ok') }}
            </a-button>
          </a-space>
        </template>
        <TimeSeriesChart
          v-if="isTimestamp && chartOptions.xAxis"
          :options="chartOptions"
          :height="chartHeight"
          :interaction="false"
        />
        <Chart v-else :height="chartHeight" :option="chartOptions" :update-options="updateOptions" />
      </a-spin>
      <a-row class="chart-toolbar">
        <a-form class="chart-form" layout="inline" :model="chartForm">
          <a-form-item :label="$t('dashboard.chartType')">
            <a-select v-model="chartForm.chartType" :trigger-props="triggerProps">
              <a-option v-for="item of chartTypeOptions" :key="item.key" :value="item.value" :label="item.value" />
            </a-select>
          </a-form-item>
          <a-form-item :label="$t('dashboard.yType')">
            <a-select
              v-model="chartForm.selectedYTypes"
              multiple
              :placeholder="$t('dashboard.pleaseSelect')"
              :allow-search="false"
              :trigger-props="triggerProps"
            >
              <a-option v-for="item of yOptions" :key="item" :value="item" :label="item">
                {{ item }}
              </a-option>
            </a-select>
          </a-form-item>
          <a-form-item :label="$t('dashboard.xType')">
            <a-select
              v-model="chartForm.xAxisType"
              value-key="name"
              :placeholder="$t('dashboard.pleaseSelect')"
              :allow-search="false"
              :trigger-props="triggerProps"
            >
              <a-option v-for="item of xOptions" :key="item.name" :value="item">
                {{ item.name }}
              </a-option>
            </a-select>
          </a-form-item>
          <a-form-item :label="$t('dashboard.groupBy')">
            <a-select
              v-model="chartForm.groupBySelectedTypes"
              multiple
              allow-clear
              :disabled="isGroupByDisabled"
              :trigger-props="triggerProps"
            >
              <a-option v-for="item of groupByOptions" :key="item.index" :value="item.name">
                {{ item.name }}
              </a-option>
            </a-select>
          </a-form-item>
        </a-form>
      </a-row>
    </a-spin>
  </a-card>
</template>

<script lang="ts" setup>
  import { shallowRef, type PropType } from 'vue'
  import type { datasetType, ResultType, ChartFormType, SeriesType } from '@/store/modules/code-run/types'
  import useDataChart from '@/hooks/data-chart'
  import { groupByToMap } from '@/utils'
  import { useDateTimeFormat } from '@/hooks'
  import TimeSeriesChart from '@/components/time-series-chart/index.vue'
  import { timeAxis, timeSeriesYAxisLine, timeTooltip } from '@/components/time-series-chart/option'
  import { convertTimestampToMilliseconds } from '@/utils/date-time'
  import chartTheme from '@/components/chart/chartTheme.json'
  import type { EChartsOption } from 'echarts'
  import { chartTypeOptions, updateOptions, timestampTypes } from '../../../config'

  const props = defineProps({
    data: {
      type: Object as PropType<ResultType>,
      default: () => ({
        records: { rows: [], schema: { column_schemas: [] } },
        dimensionsAndXName: {
          dimensions: [],
          xAxis: '',
        },
        key: -1,
        type: '',
      }),
    },
    defaultChartForm: {
      type: Object as PropType<ChartFormType>,
      default: () => ({
        chartType: 'line',
        selectedYTypes: [],
        groupBySelectedTypes: [],
      }),
    },

    hasHeader: {
      type: Boolean,
      default: true,
    },
  })

  const isGroupByDisabled = ref(false)
  const isChartLoading = ref(false)
  const chartOptions = shallowRef<EChartsOption>({})
  const seriesCount = ref(0)
  const chartHeight = ref('330px')
  const chartWidth = ref<number>(596)

  const { yOptions, hasChart, groupByOptions, chartForm, xOptions } = useDataChart(props.data)
  // TODO: To add this props in every select should not be the best option.
  const triggerProps = {
    'update-at-scroll': true,
  }

  const generateSeries = (name: string, isGroup?: boolean, datasetIndex?: number) => {
    // TODO: not sure this `isGroup` is the best way

    const series: SeriesType = {
      name,
      type: chartForm.chartType,
      smooth: false,
      encode: {
        x: chartForm.xAxisType.name,
        y: name,
        label: [name],
      },
      symbolSize: 4,
      datasetIndex: 1,
    }
    if (isGroup) {
      series.datasetIndex = datasetIndex
      series.encode.label = [name, chartForm.selectedYTypes[0]]
      series.encode.y = chartForm.selectedYTypes[0]
    }
    if (chartForm.chartType === 'line(smooth)') {
      series.type = 'line'
      series.smooth = true
      series.symbolSize = 0
    }
    return series
  }

  // Use timezone-aware date formatting
  const { formatDateTime } = useDateTimeFormat()

  const getChartConfig = (yAxisTypes: string[]) => {
    const series: Array<SeriesType> = []
    const legendNames: Array<string> = []
    const dataset: Array<datasetType> = []
    if (chartForm.groupBySelectedTypes.length === 0) {
      dataset.push({
        dimensions: props.data.dimensionsAndXName.dimensions,
        source: props.data.records.rows,
      })
      dataset.push({
        transform: {
          type: 'sort',
          config: { dimension: chartForm.xAxisType.name, order: 'asc' },
        },
      })
      yAxisTypes.forEach((yAxisName: string) => {
        series.push(generateSeries(yAxisName))
        legendNames.push(yAxisName)
      })
      isChartLoading.value = false
    } else {
      const dataWithGroup = groupByToMap(props.data.records.rows, (value: any) => {
        let string = ``
        chartForm.groupBySelectedTypes.forEach((typeName: string, index: number) => {
          const typeIndex: number = groupByOptions.value.find(({ name }) => name === typeName)?.index ?? -1
          string = index === 0 ? `${value[typeIndex]}` : `${string}, ${value[typeIndex]}`
        })
        return string
      })
      seriesCount.value = dataWithGroup.size
      if (seriesCount.value > 20) {
        isChartLoading.value = true
      } else {
        isChartLoading.value = false
      }
      let datasetIndex = -1
      dataWithGroup.forEach((groupResults: [][], key: string) => {
        legendNames.push(key)
        dataset.push({
          dimensions: props.data.dimensionsAndXName.dimensions,
          source: groupResults,
        })
        dataset.push({
          transform: {
            type: 'sort',
            config: { dimension: chartForm.xAxisType.name, order: 'asc' },
          },
          fromDatasetIndex: (datasetIndex += 1),
        })
        series.push(generateSeries(key, true, (datasetIndex += 1)))
      })
    }
    return { series, legendNames, dataset }
  }

  const isTimestamp = computed(() => timestampTypes.includes(chartForm.xAxisType.data_type))

  // Keep the original query rows untouched for the table and other chart selections.
  const normalizeTimeColumn = (dataset: datasetType[]) => {
    const index = props.data.dimensionsAndXName.dimensions.findIndex((d) => d.name === chartForm.xAxisType.name)
    let min = Infinity
    let max = -Infinity
    dataset.forEach((entry) => {
      if (!entry.source) return
      entry.source = entry.source.flatMap((row) => {
        if (row[index] == null) return []
        const ms = convertTimestampToMilliseconds(Number(row[index]), chartForm.xAxisType.data_type)
        if (!Number.isFinite(ms)) return []
        min = Math.min(min, ms)
        max = Math.max(max, ms)
        const copy = row.slice()
        copy[index] = ms
        return [copy]
      })
    })
    return max > min ? timeAxis(min, max) : { type: 'time', clipBarsToGrid: true }
  }

  const makeOptions = () => {
    const { series, legendNames, dataset } = getChartConfig(chartForm.selectedYTypes)
    const xAxis: any = {
      axisLine: {
        lineStyle: {
          type: 'solid',
        },
      },
      axisLabel: {},
    }

    const dataType = chartForm.xAxisType.data_type

    if (!isTimestamp.value) {
      xAxis.axisLabel.formatter = (value: number) => {
        return formatDateTime(value, dataType) ?? String(value)
      }
      xAxis.axisPointer = {
        label: {
          formatter: (params: any) => {
            const { value } = params
            return formatDateTime(value, dataType) ?? String(value)
          },
        },
      }
      xAxis.min = (value: any) => {
        return value.min
      }
    }

    const legendIconHeight = 14
    const legendIconWidth = 30
    const legendItemGap = 12
    const legendTextLineHeight = 15
    const legendToBottom = 2
    const gridHeight = 240
    const legendToGridGap = 24
    // Legend font size: 12px
    // monospace font width: 7.23px

    // TODO: better calculation for legend height
    // legendNames.forEach((name: string) => {
    //   const width = name.length * 7.23 + legendIconWidth + legendItemGap
    // })

    const legendsTotalLength =
      // legend names width
      legendNames.join('').length * 7.23 +
      // legend icons width
      legendIconWidth * legendNames.length +
      // legend gap
      legendItemGap * (legendNames.length - 1)

    const legendsRowCount = Math.ceil(legendsTotalLength / chartWidth.value)
    const legendHight = legendsRowCount * legendTextLineHeight + legendItemGap * (legendsRowCount - 1)
    const gridToBottom = legendHight + legendToGridGap
    chartHeight.value = `${gridToBottom + gridHeight}px`

    return {
      legend: {
        data: legendNames,
        bottom: legendToBottom,
        height: legendHight,
        itemGap: legendItemGap,
        itemWidth: legendIconWidth,
        itemHeight: legendIconHeight,
        borderWidth: 0,
        // TODO: legend width, overflow and tooltip
        textStyle: {
          overflow: 'truncate',
          fontFamily: 'Google Sans Code',
          lineHeight: legendTextLineHeight,
        },
      },
      grid: {
        containLabel: true,
        left: 12,
        right: 12,
        top: 12,
        bottom: gridToBottom,
      },
      ...(isTimestamp.value ? { animation: false, color: chartTheme.color } : {}),
      tooltip: isTimestamp.value
        ? timeTooltip({ bar: chartForm.chartType === 'bar' })
        : {
            trigger: 'axis',
            appendToBody: true,
            formatter: (params: any) => {
              if (!params || !Array.isArray(params) || params.length === 0) return ''
              const param = params[0]
              const timeValue = param.value[0] || param.axisValue

              // Format time based on data type
              const timeStr = formatDateTime(timeValue, dataType) ?? String(timeValue)

              let content = `<div style="margin-bottom: 8px; font-weight: 600;">${timeStr}</div>`

              params.forEach((p: any) => {
                const value = p.value[1] !== undefined ? p.value[1] : p.value
                if (value === null || value === undefined) return

                content += `
              <div style="margin: 2px 0;">
                <span style="display: inline-block; width: 10px; height: 10px; background: ${p.color}; border-radius: 50%; margin-right: 8px;"></span>
                <span>${p.seriesName}:</span>
                <span style="float: right; margin-left: 20px;">${value}</span>
              </div>
            `
              })

              return content
            },
          },
      dataset,
      xAxis: isTimestamp.value ? normalizeTimeColumn(dataset) : xAxis,
      yAxis: {
        axisLine: isTimestamp.value ? timeSeriesYAxisLine : { lineStyle: { type: 'solid' } },
        min: 'dataMin',
        max: 'dataMax',
      },
      series,
    }
  }

  // TODO: Might need to change this
  onMounted(() => {
    if (hasChart.value) {
      chartForm.chartType = props.defaultChartForm.chartType || 'line'

      chartForm.selectedYTypes = props.defaultChartForm.selectedYTypes?.length
        ? props.defaultChartForm.selectedYTypes
        : [yOptions.value[0]]

      chartForm.xAxisType = props.defaultChartForm.xAxisType?.name
        ? props.defaultChartForm.xAxisType
        : xOptions.value[0]

      if (props.defaultChartForm.groupBySelectedTypes?.length) {
        chartForm.groupBySelectedTypes = props.defaultChartForm.groupBySelectedTypes
      } else if (groupByOptions.value.length) {
        chartForm.groupBySelectedTypes = groupByOptions.value.map((item) => item.name)
      }
    }
  })

  const drawChart = () => {
    chartWidth.value = 800

    chartOptions.value = makeOptions() as EChartsOption
  }

  const showChart = () => {
    isChartLoading.value = false
  }

  watchEffect(() => {
    if (chartForm.selectedYTypes.length !== 1) {
      isGroupByDisabled.value = true
      chartForm.groupBySelectedTypes = []
    } else {
      isGroupByDisabled.value = false
    }
  })

  watch(
    [chartForm, () => props],
    () => {
      drawChart()
    },
    {
      deep: true,
    }
  )

  defineExpose({
    hasChart,
  })
</script>

<style scoped lang="less">
  .chart-form {
    :deep(.arco-select-view-single) {
      min-width: 180px;
    }
    :deep(.arco-select-view-multiple.arco-select-view-size-medium) {
      font-size: 14px;
      min-width: 180px;
    }
    .arco-form-item-layout-inline {
      margin-right: 38px;
    }
  }

  .chart-toolbar {
    padding: var(--gpt-toolbar-padding);
    background: var(--gpt-bg-header);
  }
</style>
