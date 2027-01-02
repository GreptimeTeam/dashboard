<template lang="pug">
a-layout.new-layout.new-layout--workspace
  a-resize-box(
    v-model:width="sidebarWidth"
    :directions="['right']"
    :style="{ 'min-width': '100px', 'max-width': '40vw' }"
    :class="hideSidebar ? 'hide-sider' : ''"
  )
    a-layout-sider(style="height: 100%" :width="actualSidebarWidth")
      MetricSidebar(@copyText="handleCopyText" @insertText="handleInsertText")

  a-layout-content.layout-content.gpt-query-workspace
    a-card.gpt-workspace-pane(:bordered="false")
      .query-section.gpt-query-strip
        PromQLEditor(
          ref="promqlEditorRef"
          v-model="currentQuery"
          :placeholder="$t('metrics.queryPlaceholder')"
          :query-loading="queryLoading"
          @query="handleRunQuery"
        )

    a-card.metrics-result-card.gpt-results-pane(:bordered="false")
      .metrics-result-toolbar.gpt-results-toolbar.gpt-results-toolbar--navigation
        ResultViewSwitch(
          :model-value="activeTab === 'graph' ? 'chart' : 'table'"
          @update:model-value="setActiveTab($event === 'chart' ? 'graph' : 'table')"
        )
        a-space
          ResultCount(
            v-if="seriesCount != null"
            series
            :count="seriesCount"
            :step="activeTab === 'graph' ? currentStep : undefined"
          )
          TableDisplayOptions(v-if="activeTab === 'table'" v-model:compact="compactRows" v-model:wrap="wrap")

      .metrics-result-content
        .metrics-table-view(v-show="activeTab === 'table'")
          .section-title
            a-space
              TimezoneInstantPicker(
                v-model="instantQueryTime"
                size="small"
                allow-clear
                style="width: 210px"
                :placeholder="$t('metrics.evalTime')"
                @change="syncUrlAndRun"
              )

          .table-section.gpt-table-panel.gpt-grid-after-toolbar
            DataGrid(
              :data="tableData"
              :empty-description="tableResults == null ? t('dashboard.queryResultsEmpty') : undefined"
              :size="compactRows ? 'mini' : 'medium'"
              :wrap-line="wrap"
              :columns="tableColumns"
              :loading="queryLoading"
              :show-context-menu="false"
              :show-header="tableResults != null"
              :enable-cell-copy="true"
            )
              template(#column-series="{ record }")
                .series-cell
                  | {{ record.metricName }}{
                  template(v-if="record.labels && record.labels.length > 0")
                    template(v-for="(label, index) in record.labels" :key="index")
                      strong {{ label.key }}
                      | ="{{ label.value }}"
                      span(v-if="index < record.labels.length - 1") ,
                  | }
              template(#column-values="{ record }")
                .values-cell {{ record.values }}

        .metrics-graph-view(v-show="activeTab === 'graph'")
          MetricsChart
</template>

<script setup lang="ts">
  import ResultCount from '@/components/result-toolbar/ResultCount.vue'
  import TableDisplayOptions from '@/components/result-toolbar/TableDisplayOptions.vue'
  import ResultViewSwitch from '@/components/result-toolbar/ResultViewSwitch.vue'
  import { ref, computed, onMounted, watch, nextTick, provide } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { useRoute, useRouter } from 'vue-router'
  import { useSeries } from '@/hooks/use-series'
  import useUrlQueryRun, { mintQueryId } from '@/hooks/use-url-query-run'
  import useUiPref from '@/composables/use-ui-pref'
  import TimezoneInstantPicker from '@/components/time-select/instant-picker.vue'
  import { Message } from '@arco-design/web-vue'
  import { storeToRefs } from 'pinia'
  import { useDebounceFn } from '@vueuse/core'
  import { useAppStore } from '@/store'
  import DataGrid from '@/components/data-grid/DataGrid.vue'
  import { promInstantResultToTableRows } from '@/observability/metrics/prom-instant-table'
  import type { MetricsContext } from './types'
  import MetricSidebar from './components/metric-sidebar.vue'
  import PromQLEditor from './components/prom-ql-editor.vue'
  import MetricsChart from './components/metrics-chart.vue'

  defineOptions({
    name: 'Metrics',
  })

  const { t } = useI18n()
  const route = useRoute()
  const router = useRouter()
  /** Assigned once the run gate is created below; a page-run marks the id it recorded. */
  const runGate: { markExecuted: (id?: string) => void } = { markExecuted: () => undefined }

  /** A run records its own id so the URL is runnable; the gate must not re-run it. */
  function recordRunId(): string | undefined {
    if (typeof route.query.queryId === 'string') return undefined
    const id = mintQueryId()
    runGate.markExecuted(id)
    return id
  }
  const seriesHook = useSeries()
  const {
    currentQuery,
    rangeQueryResult,
    instantQueryResult: tableResults,
    executeQuery,
    executeInstantQuery,
    rangeTime,
    time,
    currentStep,
    queryLoading,
    instantQueryTime,
  } = seriesHook

  const sidebarWidth = useUiPref('metricsSidebarWidth', 228)
  const activeTab = ref(route.query.tab || 'table')
  const chartType = ref('line')
  const stepSelectionType = ref('medium')
  const hasInitParams = ref(false)

  /**
   * True while the URL is being applied to the controls. Control changes in that window are an
   * echo of the URL, not a user action — the URL's own `queryId` already runs the query, so
   * `handleControlsChange` must not run it a second time.
   */
  let hydrating = false

  // Initialize from URL query parameters
  const initializeFromQuery = () => {
    hydrating = true
    nextTick(() => {
      hydrating = false
    })
    const {
      promql,
      timeLength,
      timeRange: urlTimeRange,
      stepType,
      stepValue,
      chartType: urlChartType,
      tab,
      instantTime,
    } = route.query

    if (promql && typeof promql === 'string') {
      currentQuery.value = decodeURIComponent(promql)
      hasInitParams.value = true
    }

    if (timeLength !== undefined) {
      const length = parseInt(timeLength as string, 10)
      if (!Number.isNaN(length)) {
        time.value = length
        if (rangeTime.value.length > 0) {
          rangeTime.value = []
        }
      }
    }

    if (urlTimeRange && Array.isArray(urlTimeRange)) {
      rangeTime.value = urlTimeRange as [string, string]
      time.value = 0
    }

    if (stepType && typeof stepType === 'string') {
      stepSelectionType.value = stepType
    }

    if (stepValue && typeof stepValue === 'string') {
      currentStep.value = Number(stepValue)
    }

    if (urlChartType && typeof urlChartType === 'string') {
      chartType.value = urlChartType
    }

    if (tab && typeof tab === 'string' && ['graph', 'table'].includes(tab)) {
      activeTab.value = tab
    }

    if (instantTime && typeof instantTime === 'string') {
      // Convert Unix timestamp string to Date
      const unixTimestamp = parseInt(instantTime, 10)
      if (!Number.isNaN(unixTimestamp)) {
        instantQueryTime.value = new Date(unixTimestamp * 1000)
      }
    }
  }

  /**
   * Persist the controls to the URL. Same role as `useQueryUrlSync` on Logs/Traces: it never
   * starts a query — runs are explicit (Run, control changes, the `queryId` run gate).
   * `runId` records a user-triggered run so the URL itself is runnable.
   */
  const updateQueryParams = (runId?: string) => {
    const query = { ...route.query }

    if (currentQuery.value.trim()) {
      query.promql = encodeURIComponent(currentQuery.value)
    } else {
      delete query.promql
    }

    if (rangeTime.value.length === 2) {
      query.timeRange = rangeTime.value
      delete query.timeLength
    } else {
      query.timeLength = time.value.toString()
      delete query.timeRange
    }

    query.stepType = stepSelectionType.value
    query.stepValue = currentStep.value.toString()

    if (chartType.value && chartType.value !== 'line') {
      query.chartType = chartType.value
    } else {
      delete query.chartType
    }

    query.tab = activeTab.value

    if (instantQueryTime.value && activeTab.value === 'table') {
      // Convert Date to Unix timestamp string for URL
      const unixTimestamp = Math.floor(instantQueryTime.value.getTime() / 1000).toString()
      query.instantTime = unixTimestamp
    } else {
      delete query.instantTime
    }

    if (runId) query.queryId = runId

    const prevQuery = { ...route.query }
    delete prevQuery.queryId
    const newQueryWithoutId = { ...query }
    delete newQueryWithoutId.queryId

    const paramsChanged = JSON.stringify(prevQuery) !== JSON.stringify(newQueryWithoutId)

    if (paramsChanged) {
      router.push({ query })
    } else {
      router.replace({ query })
    }
  }

  // Computed properties
  const actualSidebarWidth = computed(() => {
    const minWidth = 180
    const maxWidth = window.innerWidth * 0.4
    return Math.max(minWidth, Math.min(sidebarWidth.value, maxWidth))
  })

  const tableData = computed(() => promInstantResultToTableRows(tableResults.value))

  const tableColumns = computed(() => [
    { name: 'series', data_type: 'string', title: t('drilldown.queryResults.columnSeries') },
    { name: 'values', data_type: 'string', title: t('drilldown.queryResults.columnValues') },
  ])

  const promqlEditorRef = ref()

  const seriesCount = computed(
    () => (activeTab.value === 'graph' ? rangeQueryResult.value : tableResults.value)?.length
  )

  const compactRows = useUiPref('metricsTableCompactRows', false)
  const wrap = useUiPref('metricsTableWrapLines', false)

  /** Execute whatever the controls currently ask for. */
  async function executeCurrent() {
    if (activeTab.value === 'graph') {
      await executeQuery(currentQuery.value)
    } else if (activeTab.value === 'table') {
      await executeInstantQuery(currentQuery.value)
    }
  }

  /**
   * A page-level run is always the same two steps: persist the controls to the URL, then query
   * them. Debounced so one gesture settles first — picking a range makes the step selector derive
   * a new step a moment later, and an early run would query once with the stale step.
   */
  const syncUrlAndRun = useDebounceFn(async () => {
    if (!currentQuery.value.trim()) return
    updateQueryParams(recordRunId())
    await executeCurrent()
  }, 50)

  /** Chart controls (time range, step, datazoom) changed — not a run while the URL is applied. */
  function handleControlsChange() {
    if (hydrating) return
    syncUrlAndRun()
  }

  const setActiveTab = (tab: 'table' | 'graph') => {
    activeTab.value = tab
    // Keep the settle delay the old URL-mint watcher had before querying the other view.
    setTimeout(syncUrlAndRun, 200)
  }

  const handleRunQuery = () => syncUrlAndRun()

  /** Datazoom writes the range; the chart's control watcher runs the query once. */
  const handleTimeRangeUpdate = (newTimeRange: [number, number]) => {
    time.value = 0
    rangeTime.value = [newTimeRange[0].toString(), newTimeRange[1].toString()]
  }
  provide<MetricsContext>('metricsContext', {
    ...seriesHook,
    chartType,
    stepSelectionType,
    handleTimeRangeUpdate,
    handleControlsChange,
  })

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      Message.success(t('metrics.copiedToClipboard'))
    } catch (err) {
      Message.error(t('metrics.copyFailed'))
    }
  }

  const handleInsertText = (text: string) => {
    if (promqlEditorRef.value) {
      promqlEditorRef.value.replaceEditorContent(text)
    } else {
      currentQuery.value = text
    }
  }

  // Hydrate before the URL run gate so cold `?promql=` is visible to `canExecute`.
  initializeFromQuery()

  // URL state changes (a link from another page, browser back) only hydrate the controls.
  // Execution is the gate's job below: it needs a `queryId`.
  watch(
    () => {
      const { queryId, ...otherParams } = route.query
      return otherParams
    },
    (newParams, oldParams) => {
      if (JSON.stringify(newParams) === JSON.stringify(oldParams)) return
      initializeFromQuery()
    },
    { deep: true }
  )

  runGate.markExecuted = useUrlQueryRun({
    canExecute: () => Boolean(currentQuery.value.trim()),
    onExecute: executeCurrent,
  }).markExecuted

  const { hideSidebar } = storeToRefs(useAppStore())
</script>

<style lang="less" scoped>
  :deep(.arco-layout-sider-light) {
    box-shadow: none !important;
  }

  .metrics-result-toolbar,
  .metrics-result-toolbar > .arco-space {
    flex-wrap: wrap;
    row-gap: var(--gpt-gap-xs);
  }

  .section-title {
    .arco-space {
      align-items: center;
    }

    .arco-input-wrapper {
      margin-left: 8px;
    }
  }

  .table-controls {
    margin-bottom: var(--gpt-gap-xl);
    border-bottom: 1px solid var(--gpt-border-default);

    .arco-space {
      align-items: center;
    }
  }
  .metrics-result-content {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .metrics-graph-view {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .metrics-table-view {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .table-section {
    flex: 1;
    min-height: 0;
  }

  .data-grid:not(.data-grid--wrap) .series-cell,
  .data-grid:not(.data-grid--wrap) .values-cell {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
