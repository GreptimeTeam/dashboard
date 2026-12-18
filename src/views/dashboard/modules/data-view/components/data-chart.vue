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
    <div v-if="needsConfirmation" class="chart-message">
      <a-space direction="vertical" align="center">
        <span>
          <icon-exclamation-circle-fill class="warning-color" />
          {{ $tc('dashboard.chartLoadingTip', items.length, { count: items.length }) }}
        </span>
        <a-button type="primary" @click="confirmed = true">{{ $t('dashboard.ok') }}</a-button>
      </a-space>
    </div>
    <TimeSeriesChart v-else-if="chartOptions" :options="chartOptions" height="280px" :interaction="false" />
    <div v-else class="chart-message"><a-empty :description="$t('dashboard.noChartPoints')" /></div>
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
            <a-option v-for="item of groupByOptions" :key="item.name" :value="item.name">
              {{ item.name }}
            </a-option>
          </a-select>
        </a-form-item>
      </a-form>
    </a-row>
  </a-card>
</template>

<script lang="ts" setup>
  import { computed, ref, watch, type PropType } from 'vue'
  import type { ResultType, ChartFormType } from '@/store/modules/code-run/types'
  import useDataChart from '@/hooks/data-chart'
  import TimeSeriesChart from '@/components/time-series-chart/index.vue'
  import { chartTypeOptions } from '../../../config'
  import { querySeries, queryChartOption } from './query-chart'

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

  const { yOptions, hasChart, groupByOptions, chartForm, xOptions } = useDataChart(props)
  const triggerProps = { 'update-at-scroll': true }
  const isGroupByDisabled = computed(() => chartForm.selectedYTypes.length !== 1)
  watch(
    isGroupByDisabled,
    (disabled) => {
      if (disabled) chartForm.groupBySelectedTypes = []
    },
    { immediate: true }
  )
  const confirmed = ref(false)
  const items = computed(() => (hasChart.value ? querySeries(props.data.records, chartForm) : []))
  watch(items, () => {
    confirmed.value = false
  })
  const needsConfirmation = computed(
    () => chartForm.groupBySelectedTypes.length > 0 && items.value.length > 20 && !confirmed.value
  )
  const chartOptions = computed(() =>
    items.value.length && !needsConfirmation.value
      ? queryChartOption(items.value, chartForm.chartType, props.data.promRange)
      : undefined
  )

  defineExpose({
    hasChart,
  })
</script>

<style scoped lang="less">
  .chart-message {
    height: 280px;
    display: grid;
    place-items: center;
  }

  .chart-form {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
    gap: 8px 16px;
    width: 100%;

    .arco-form-item-layout-inline {
      min-width: 0;
      margin: 0;
    }

    :deep(.arco-form-item-wrapper-col) {
      min-width: 0;
      flex: 1;
    }
  }

  .chart-toolbar {
    padding: var(--gpt-toolbar-padding);
    background: var(--gpt-bg-header);
  }
</style>
