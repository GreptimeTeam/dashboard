<template>
  <RawChart
    ref="chart"
    :height="height"
    :options="options"
    :time-interaction="interaction"
    @layout="layout"
    @time-range-change="onRangeChange"
  />
</template>

<script setup lang="ts">
  import { ref } from 'vue'
  import type { ECharts, EChartsOption } from 'echarts'
  import type { ChartTimeRangeMs } from '../raw-chart/time-interaction'
  import RawChart from '../raw-chart/index.vue'
  import { fitTimeSeriesLayout } from './option'
  import './bar-clip'

  const props = withDefaults(
    defineProps<{ options: EChartsOption; height?: string; interaction?: boolean; barWidthMs?: number }>(),
    { interaction: true }
  )
  const emit = defineEmits<{ (e: 'timeRangeChange', value: [number, number]): void }>()
  const chart = ref<InstanceType<typeof RawChart>>()
  let previous: ReturnType<typeof fitTimeSeriesLayout>
  function onRangeChange(range: [number, number]) {
    if (previous) previous.startMs = range[0] * 1000
    emit('timeRangeChange', range)
  }
  function layout(instance: ECharts, options: EChartsOption, released?: ChartTimeRangeMs) {
    previous = fitTimeSeriesLayout(instance, options, previous, props.barWidthMs, released)
  }
  defineExpose({ getInstance: () => chart.value?.getInstance() })
</script>
