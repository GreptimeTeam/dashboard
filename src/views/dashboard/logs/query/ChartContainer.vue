<template lang="pug">
a-card(:bordered="false")
  template(#title)
    .chart-header
      a-dropdown(size="small" :popup-max-height="false" @select="select")
        a-button.chart-menu-trigger(type="text" size="small")
          | {{ menuStr }} &nbsp;
          icon-down
        template(#content)
          a-doption(value="count" :class="{ selected: currChart === 'count' }") {{ $t('logsQuery.rowCountOverTime') }}
          a-dsubmenu(trigger="hover" position="lt" :option-props="{ class: { selected: currChart === 'frequency' } }")
            template(#default)
              | {{ $t('logsQuery.frequencyDistribution') }}
            template(#content)
              a-doption(
                v-for="field in filterFields"
                :key="field"
                :value="`frequency_${field}`"
                :class="{ selected: currChart === 'frequency' && frequencyField === field }"
              ) {{ field }}
      a-button(type="text" size="small" @click="toggleChart")
        template(#icon)
          icon-down(v-if="chartExpanded")
          icon-right(v-else)

  template(v-if="chartExpanded")
    .chart-content
      CountChart(
        v-if="currChart == 'count'"
        ref="countChartRef"
        :query-state="queryState"
        @timeRangeUpdate="handleTimeRangeUpdate"
      )
      FunnelChart(
        v-if="currChart == 'frequency'"
        :key="frequencyField"
        ref="funnelChartRef"
        :column="frequencyField"
        :query-state="queryState"
      )
</template>

<script setup name="ChartContainer" lang="ts">
  import { ref, computed, watch, nextTick } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { IconDown, IconRight } from '@arco-design/web-vue/es/icon'
  import type { ColumnType, TSColumn, QueryState } from '@/types/query'
  import CountChart from '@/components/count-chart/index.vue'
  import useUiPref from '@/composables/use-ui-pref'
  import FunnelChart from './FunnelChart.vue'

  const { t } = useI18n()

  interface Props {
    columns?: ColumnType[]
    rows?: any[]
    queryState?: QueryState | null
  }

  const props = withDefaults(defineProps<Props>(), {
    columns: () => [],
    rows: () => [],
    queryState: null,
  })

  const emit = defineEmits(['timeRangeUpdate'])

  const currChart = ref('count')

  const frequencyField = ref('')
  const countChartRef = ref()
  const funnelChartRef = ref()

  // Chart expanded state is session-only.
  const chartExpanded = useUiPref('logQueryChartExpanded', true)

  const filterFields = computed(() => {
    try {
      if (!props.columns || !Array.isArray(props.columns)) return []
      return props.columns
        .filter((column) => column && column.data_type === 'String')
        .map((column) => column.name)
        .filter((name) => name)
    } catch (error) {
      return []
    }
  })

  const menuStr = computed(() => {
    if (currChart.value === 'count') {
      return t('logsQuery.rowCountOverTime') as string
    }
    return t('logsQuery.frequencyDistribution') as string
  })

  // Method to trigger the current chart query based on chart type
  function triggerCurrentChartQuery() {
    if (!chartExpanded.value || !props.queryState.sql) return

    if (currChart.value === 'count' && countChartRef.value) {
      nextTick(() => {
        countChartRef.value.executeCountQuery()
      })
    } else if (currChart.value === 'frequency' && funnelChartRef.value) {
      nextTick(() => {
        funnelChartRef.value.executeChartQuery()
      })
    }
  }

  function select(action) {
    currChart.value = action.split('_')[0]
    if (currChart.value === 'frequency') {
      frequencyField.value = action.substring('frequency'.length + 1)
    }
    // CountChart no longer auto-fetches on mount; re-trigger after the chart swaps.
    nextTick(() => {
      triggerCurrentChartQuery()
    })
  }

  // Handle chart expansion/collapse
  function toggleChart() {
    chartExpanded.value = !chartExpanded.value

    // Trigger chart data fetch when expanding
    if (chartExpanded.value && props.queryState.sql) {
      nextTick(() => {
        triggerCurrentChartQuery()
      })
    }
  }

  function handleTimeRangeUpdate(timeRange: [number, number]) {
    emit('timeRangeUpdate', timeRange)
  }

  // Expose the methods to parent component
  defineExpose({
    triggerCurrentChartQuery,
  })
</script>

<style lang="less" scoped>
  .chart-content {
    padding: var(--gpt-section-padding-y) var(--gpt-page-padding-x) var(--gpt-page-padding-x);
  }

  .chart-menu-trigger {
    color: var(--gpt-text-primary);
    border: 1px solid rgb(209, 213, 219);
  }
</style>
