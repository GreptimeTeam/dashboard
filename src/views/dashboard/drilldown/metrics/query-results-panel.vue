<template>
  <div class="query-results-panel">
    <a-alert v-if="error" type="error" show-icon :title="error" />
    <div v-else class="gpt-results-toolbar">
      <ResultCount v-if="result?.hasResult && !loading" series :count="rows.length" />
      <TableDisplayOptions v-model:compact="compactRows" v-model:wrap="wrap" class="result-options" />
    </div>
    <div v-if="!error" class="query-results-table">
      <DataGrid
        :data="rows"
        :empty-description="emptyDescription"
        :size="compactRows ? 'mini' : 'medium'"
        :wrap-line="wrap"
        :columns="tableColumns"
        :loading="loading"
        :show-context-menu="false"
        :show-header="result?.hasResult ?? false"
        :enable-cell-copy="true"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
  import ResultCount from '@/components/result-toolbar/ResultCount.vue'
  import TableDisplayOptions from '@/components/result-toolbar/TableDisplayOptions.vue'
  import useUiPref from '@/composables/use-ui-pref'
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'
  import DataGrid from '@/components/data-grid/DataGrid.vue'
  import type { MetricMainChartResult } from './metric-main-chart.vue'
  import mapMainChartCachedToTableRows from '@/observability/metrics/main-chart-table'

  const props = defineProps<{
    result: MetricMainChartResult | null
  }>()

  const { t } = useI18n()

  const loading = computed(() => props.result?.loading ?? false)
  const error = computed(() => props.result?.error ?? null)

  const rows = computed(() => {
    try {
      const mapped = mapMainChartCachedToTableRows(props.result?.cached)
      return Array.isArray(mapped) ? mapped : []
    } catch (err) {
      console.error('[QueryResultsPanel] failed to map main chart cache', err)
      return []
    }
  })

  const compactRows = useUiPref('metricsTableCompactRows', false)
  const wrap = useUiPref('metricsTableWrapLines', false)

  const tableColumns = computed(() => [
    { name: 'series', data_type: 'string', title: t('drilldown.queryResults.columnSeries') },
    { name: 'values', data_type: 'string', title: t('drilldown.queryResults.columnValues') },
  ])

  const emptyDescription = computed(() => t('drilldown.queryResults.emptyDescription'))
</script>

<style scoped lang="less">
  .query-results-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .result-options {
    margin-inline-start: auto;
  }

  .query-results-table {
    flex: 1 1 0;
    min-height: 0;
  }
</style>
