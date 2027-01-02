<template lang="pug">
.query-layout.query-layout--stack.trace-query-container.query-container.drilldown-body
  .page-header.gpt-page-header
    | {{ $t('menu.dashboard.traces') }}
  .content-wrapper.query-layout-cards
    a-card(:bordered="false")
      .toolbar
        a-radio-group(v-model="editorType" type="button" size="medium")
          a-radio(value="builder") {{ $t('logsQuery.builder') }}
          a-radio(value="text") {{ $t('logsQuery.code') }}
        TimeRangeSelect(
          ref="timeRangeSelectRef"
          v-model:time-length="time"
          v-model:time-range="rangeTime"
          button-type="outline"
          button-size="medium"
        )
        a-button(
          type="primary"
          size="medium"
          :loading="loading"
          @click="handleQuery"
        )
          template(#icon)
            icon-loading(v-if="loading" spin)
            icon-play-arrow(v-else)
          | {{ $t('dashboard.run') }}
        a-space(style="margin-left: auto")
          a-button(
            type="outline"
            size="medium"
            :disabled="!queryState.sql || loading"
            @click="exportSql"
          )
            template(#icon)
              svg.icon
                use(href="#export")
            | {{ $t('dashboard.exportCSV') }}

      .sql-container
        SQLBuilder(
          v-if="editorType === 'builder'"
          ref="sqlBuilderRef"
          remember-table
          signal-database-kind="traces"
          :storage-key="TRACES_QUERY_STORAGE_KEY"
          :tables-provider="traceTablesProvider"
          :form-state="builderFormState"
          :default-form-state="defaultFormState"
        )
        SqlTextEditor(v-else v-model="textEditor.textEditorState.sql" @update:sql-info="handleSqlInfoUpdate")

    template(v-if="queryState.sql || textEditor.textEditorState.sql")
      .gpt-divider-band
      a-card(:bordered="false")
        template(#title)
          .chart-header
            span {{ $t('logsQuery.rowCountOverTime') }}
            a-button(type="text" size="small" @click="handleChartToggle")
              template(#icon)
                icon-down(v-if="chartExpanded")
                icon-right(v-else)
        template(v-if="chartExpanded")
          .chart-content
            CountChart(ref="countChartRef" :query-state="queryState" @timeRangeUpdate="handleTimeRangeUpdate")

    .gpt-divider-band

    TraceTable(
      :data="rows"
      :empty-description="!queryState.sql ? $t('dashboard.queryResultsEmpty') : undefined"
      :has-more="hasMore"
      :loading-more="loadingMore"
      :load-more-failed="loadMoreFailed"
      :preview="limitNotice === 'preview'"
      :total-row-count="totalRowCount?.toString()"
      :columns="columns"
      :loading="loading"
      :query-state="queryState"
      @reach-end="loadMore"
      @filterConditionAdd="handleFilterConditionAdd"
      @trace-click="openTrace"
    )
      template(#notice)
        a-alert(v-if="limitNotice" type="warning") {{ $t(limitNotice === 'boundary' ? 'dashboard.boundaryLimit' : 'dashboard.previewLimit', { count: returnedCount }) }}
    TraceDetailDrawer(
      popup-container=".trace-query-container"
      logs-trace-enabled
      :parent-label="$t('menu.dashboard.traces')"
      :trace-id="traceDrawerId"
      :target="traceDrawerTarget"
      @close="closeTraceDrawer"
      @view-logs="openLogs"
    )
    TraceLogsDrawer(
      popup-container=".trace-query-container"
      :trace-id="logsDrawerId"
      :target="logsDrawerTarget"
      @close="closeLogsDrawer"
    )
</template>

<script setup lang="ts">
  import { ref, watch, nextTick, onMounted } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { IconCode, IconDown, IconRight, IconDownload } from '@arco-design/web-vue/es/icon'
  import useUrlQueryRun, { mintQueryId } from '@/hooks/use-url-query-run'
  import SQLBuilder from '@/components/sql-builder/index.vue'
  import SqlTextEditor from '@/components/sql-text-editor/index.vue'
  import { getSignalDatabase } from '@/observability/signal-database'
  import { listSignalTables } from '@/observability/semantics'
  import { TRACES_QUERY_STORAGE_KEY, writeQueryTable } from '@/observability/query-table-pref'
  import useUiPref from '@/composables/use-ui-pref'
  import { useI18n } from 'vue-i18n'
  import { buildTraceDetailTarget } from '@/observability/traces/trace-detail-target'
  import resolveTraceLogsDrawerTarget from '@/observability/traces/open-logs-from-trace'
  import useTraceDrawerUrlSync from '@/observability/traces/use-trace-drawer-url-sync'
  import { createRootSpanCondition } from '@/observability/traces/root-span-condition'
  import TraceTable from './components/TraceTable.vue'
  import TraceDetailDrawer from './components/TraceDetailDrawer.vue'
  import TraceLogsDrawer from './components/TraceLogsDrawer.vue'

  defineOptions({
    name: 'TraceQuery',
  })

  const { t } = useI18n()

  // 1. Time range state
  const timeRange = useTimeRange()
  const { rangeTime, time, timeRangeValues } = timeRange

  // 2. Builder form state
  const builder = useSqlBuilderHook({
    timeRangeValues,
    defaultFormState: {
      // Text mode has no DB selector; keep it on the per-signal DB.
      database: getSignalDatabase('traces'),
      // Root spans by default; the chip is an ordinary condition the user can remove.
      conditions: [createRootSpanCondition()],
    },
  })
  const { builderFormState, addFilterCondition, generateSql, defaultFormState } = builder

  /**
   * Trace table suggest must stay trace-capable (semantic trace declaration or a
   * physical `trace_id`). SQLBuilder filters this list locally, so it never falls back
   * to the name-only prefix/`>=` search that also offered non-trace tables.
   */
  const traceTablesProvider = () => listSignalTables('traces', { database: getSignalDatabase('traces') })

  // 3. Text editor state
  const textEditor = useTextEditorState()

  // 4. Query execution state
  const {
    editorType,
    executeQuery,
    exportToCSV,
    queryState,
    loading,
    columns,
    rows,
    hasMore,
    loadingMore,
    loadMoreFailed,
    loadMore,
    totalRowCount,
    limitNotice,
    returnedCount,
  } = useQueryExecution(builder, textEditor, timeRange, true)

  // 5. URL sync
  const urlSync = useQueryUrlSync({
    builderFormState,
    textEditorState: textEditor.textEditorState,
    timeRange,
    editorType,
  })
  const { initializeFromQuery, updateQueryParams } = urlSync

  const chartExpanded = useUiPref('traceChartExpanded', true)
  const countChartRef = ref()
  const sqlBuilderRef = ref()
  const timeRangeSelectRef = ref()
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

  const isTraceQueryRoute = () => route.name === 'trace-query'

  function handleSqlInfoUpdate(sqlInfo) {
    Object.assign(textEditor.textEditorState, sqlInfo)
  }

  function exportSql() {
    exportToCSV()
  }

  /**
   * Publish the table this page just queried, so the Logs Query page reads the same traces
   * table from its Logs → trace link. Code mode has no SQLBuilder, so this is the only writer
   * in that mode. Any defaulting (first table in the list) stays inside the page, never in the
   * link: the link only follows what the page published.
   */
  function publishQueryTable() {
    if (!queryState.table || !queryState.database) return
    writeQueryTable(TRACES_QUERY_STORAGE_KEY, queryState.database, queryState.table)
  }

  async function handleQuery() {
    // Keep-alive keeps this component's watchers alive after it is deactivated. Do not
    // let a cached Trace page consume query params or run while another route is active.
    if (!isTraceQueryRoute()) return

    executeQuery().then(() => {
      if (!isTraceQueryRoute()) return
      updateQueryParams(recordRunId())
      publishQueryTable()
    })
    // CountChart mounts only after queryState.sql is set — wait a tick for the ref.
    if (chartExpanded.value) {
      nextTick(() => {
        if (queryState.sql) {
          countChartRef.value?.executeCountQuery()
        }
      })
    }
  }

  function builderReady() {
    if (editorType.value === 'builder') {
      return Boolean(builderFormState.table && builderFormState.tsColumn)
    }
    return Boolean(textEditor.textEditorState.sql && textEditor.textEditorState.tsColumn)
  }

  // Guide / share links: execute when URL carries queryId (hydrate stays in useQueryUrlSync).
  runGate.markExecuted = useUrlQueryRun({
    canExecute: () => isTraceQueryRoute() && builderReady(),
    onExecute: handleQuery,
  }).markExecuted

  function handleTimeRangeUpdate(newTimeRange) {
    time.value = 0 // Switch to custom mode
    rangeTime.value = newTimeRange
    handleQuery()
  }

  function handleChartToggle() {
    chartExpanded.value = !chartExpanded.value
    if (chartExpanded.value && queryState.sql) {
      nextTick(() => {
        countChartRef.value?.executeCountQuery()
      })
    }
  }

  // Trace detail opens as a drawer over this page: the page stays mounted and the drawer state
  // lives in the URL query, so a refresh reopens it next to the list.
  const {
    traceId: traceDrawerId,
    target: traceDrawerTarget,
    open: openTraceDrawer,
    close: closeTraceDrawer,
  } = useTraceDrawerUrlSync('trace-query')

  function openTrace(payload: { traceId: string; timestamp?: unknown }) {
    const traceId = String(payload?.traceId || '').trim()
    if (!traceId) return
    openTraceDrawer(
      traceId,
      buildTraceDetailTarget({
        table: queryState.table || 'spans',
        database: queryState.database,
        timestamp: payload.timestamp,
      })
    )
  }

  // Logs of the open trace stack on top of the trace drawer, also kept in the URL.
  const {
    traceId: logsDrawerId,
    target: logsDrawerTarget,
    open: openLogsDrawer,
    close: closeLogsDrawer,
  } = useTraceDrawerUrlSync('trace-query', 'logs')

  function openLogs(span: Record<string, any>) {
    const traceId = String(span?.trace_id || traceDrawerId.value || '').trim()
    if (!traceId) return
    // No logs table chosen yet is the panel's business, not a reason to refuse the click:
    // open the drawer and let it say why there is nothing to show (same as Explore).
    openLogsDrawer(traceId, resolveTraceLogsDrawerTarget(span?.timestamp))
  }

  function handleFilterConditionAdd({ columnName, operator, value }) {
    if (sqlBuilderRef.value && sqlBuilderRef.value.addFilterCondition) {
      sqlBuilderRef.value.addFilterCondition(columnName, operator, value)
    } else {
      addFilterCondition(columnName, operator, value)
    }
  }

  onMounted(() => {
    initializeFromQuery()
  })
</script>

<style lang="less">
  @import '@/assets/style/query-layout.less';

  .chart-content {
    padding: var(--gpt-section-padding-y) var(--gpt-page-padding-x) var(--gpt-page-padding-x);
  }
</style>
