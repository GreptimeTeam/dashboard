<template>
  <div class="query-results-panel">
    <a-alert v-if="error" type="error" show-icon :title="error" />
    <div v-else class="gpt-results-toolbar">
      <ResultCount series :count="rows.length" />
      <TableDisplayOptions v-model:compact="compactRows" v-model:wrap="wrap" />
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
        :show-header="true"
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
  import type { CachedMainChart, MainChartPanelType } from '@/observability/use-metric-main-chart'
  import mapMainChartCachedToTableRows from '@/observability/metrics/main-chart-table'

  export type QueryResultsPanelResult = {
    cached: CachedMainChart | null
    loading: boolean
    error: string | null
    panelType: MainChartPanelType
    promqlQuery: string
  }

  const props = defineProps<{
    result: QueryResultsPanelResult | null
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

  .query-results-table {
    flex: 1 1 0;
    min-height: 0;
  }
</style>
