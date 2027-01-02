<template lang="pug">
.query-layout.query-layout--stack.logs-query-container.query-container.drilldown-body
  .page-header.gpt-page-header
    | {{ $t('menu.dashboard.logsQuery') }}
  .content-wrapper.query-layout-cards
    a-card(:bordered="false")
      .toolbar
        a-radio-group(
          type="button"
          size="medium"
          :model-value="editorType"
          @update:modelValue="(val) => (editorType = val)"
        )
          a-radio(value="builder") {{ $t('logsQuery.builder') }}
          a-radio(value="text") {{ $t('logsQuery.code') }}
        TimeRangeSelect(
          button-type="outline"
          button-size="medium"
          :time-length="time"
          :time-range="rangeTime"
          @update:time-length="(val) => (time = val)"
          @update:time-range="(val) => (rangeTime = val)"
        )
        a-button(
          type="primary"
          size="medium"
          :loading="queryLoading"
          @click="handleQuery"
        )
          template(#icon)
            icon-loading(v-if="queryLoading" spin)
            icon-play-arrow(v-else)
          | {{ $t('dashboard.run') }}
        a-checkbox.gpt-toolbar-checkbox(
          size="medium"
          :model-value="refresh"
          @update:modelValue="(val) => (refresh = val)"
        )
          | {{ $t('logsQuery.live') }}
        a-space(style="margin-left: auto")
          a-button(
            type="outline"
            size="medium"
            :disabled="!queryState.table || queryLoading"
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
          signal-database-kind="logs"
          :storage-key="LOGS_QUERY_STORAGE_KEY"
          :form-state="builderFormState"
          :default-form-state="defaultFormState"
        )
        SqlTextEditor(
          v-if="editorType === 'text'"
          v-model="textEditor.textEditorState.sql"
          @update:sql-info="handleSqlInfoUpdate"
        )

    .gpt-divider-band

    ChartContainer(
      ref="chartContainerRef"
      :columns="columns"
      :rows="rows"
      :query-state="queryState"
      @timeRangeUpdate="handleTimeRangeUpdate"
    )

    .gpt-divider-band

    a-card(:bordered="false")
      template(#title)
        a-space
          span.gpt-result-heading
            span {{ $t('logsQuery.results') }}
            ResultCount.results-count(
              v-if="columns.length"
              :count="rows.length"
              :total="totalRowCount"
              :preview="limitNotice === 'preview'"
              :partial="hasMore"
            )
          TableDisplayOptions(v-model:compact="compactRows" v-model:wrap="wrap")
            a-checkbox(v-model="mergeColumn" type="button" size="small")
              | {{ $t('logsQuery.singleColumn') }}
            a-checkbox(
              v-if="mergeColumn"
              v-model="showKeys"
              type="button"
              size="small"
            )
              | {{ $t('logsQuery.showKeys') }}

      template(#extra)
        a-space
          a-trigger(
            v-if="columns && columns.length"
            trigger="click"
            size="small"
            :unmount-on-close="false"
          )
            a-button(type="text")
              span.gpt-text-secondary {{ $t('logsQuery.columns') }}
              span.gpt-text-secondary(v-if="hiddenColumnCount" style="margin-left: 6px; font-size: 12px") · {{ $t('logsQuery.hiddenColumnsHint', { count: hiddenColumnCount }) }}
            template(#content)
              a-card.gpt-popover-panel.gpt-popover-panel--wide
                ColumnLayoutPanel(
                  :ordered-names="orderedSelectableColumnNames"
                  :visible-names="visibleSelectableColumnNames"
                  @update:ordered-names="onPanelOrder"
                  @update:visible-names="onPanelVisible"
                )
      a-alert(v-if="limitNotice" type="warning") {{ $t(limitNotice === 'boundary' ? 'dashboard.boundaryLimit' : 'dashboard.previewLimit', { count: returnedCount }) }}
      LogTableData.gpt-grid-after-toolbar(
        :key="`${queryState.table}-${columnModeKey}`"
        detail-popup-container=".logs-query-container"
        :wrap-line="wrap"
        :size="size"
        :data="rows"
        :columns="columns"
        :show-header="columns.length > 0"
        :empty-description="!queryState.sql ? $t('dashboard.queryResultsEmpty') : undefined"
        :loading="queryLoading"
        :has-more="hasMore"
        :loading-more="loadingMore"
        :load-more-failed="loadMoreFailed"
        :sql-mode="queryState.editorType"
        :ts-column="timestampColumn"
        :column-mode="columnMode"
        :displayed-columns="visibleColumnNames"
        :pinned-column-fields="pinnedColumnFields"
        :column-drag="columnMode === 'separate'"
        :trace-id-column="traceIdColumn"
        @trace-click="openTrace"
        @filter-condition-add="handleFilterConditionAdd"
        @reach-end="loadMore"
        @column-order-change="handleColumnOrderChange"
      )

    ExportModal(v-model:visible="exportModalVisible" :sql="exportSqlText" @confirm="handleExportConfirm")
    TraceDetailDrawer(
      popup-container=".logs-query-container"
      :parent-label="$t('menu.dashboard.logsQuery')"
      :empty-text="traceEmptyText"
      :trace-id="traceDrawerId"
      :target="traceDrawerTarget"
      @close="closeTraceDrawer"
    )
</template>

<script setup lang="ts">
  import ResultCount from '@/components/result-toolbar/ResultCount.vue'
  import TableDisplayOptions from '@/components/result-toolbar/TableDisplayOptions.vue'
  import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { Message } from '@arco-design/web-vue'
  import { useI18n } from 'vue-i18n'
  import useUrlQueryRun, { mintQueryId } from '@/hooks/use-url-query-run'
  import SQLBuilder from '@/components/sql-builder/index.vue'
  import SqlTextEditor from '@/components/sql-text-editor/index.vue'
  import { replaceTimePlaceholders } from '@/utils/sql'
  import useLogsTablePrefs from '@/observability/use-logs-table-prefs'
  import { getSignalDatabase } from '@/observability/signal-database'
  import { LOGS_QUERY_STORAGE_KEY, writeQueryTable } from '@/observability/query-table-pref'
  import { findTraceIdColumn, resolveTraceDetailTarget } from '@/observability/traces/open-trace-from-log'
  import useTraceDrawerUrlSync from '@/observability/traces/use-trace-drawer-url-sync'
  import TraceDetailDrawer from '@/views/dashboard/traces/components/TraceDetailDrawer.vue'
  import ColumnLayoutPanel from '@/components/column-layout-panel/ColumnLayoutPanel.vue'
  import ChartContainer from './ChartContainer.vue'
  import ExportModal from './ExportModal.vue'
  import LogTableData from './LogsTable.vue'

  defineOptions({
    name: 'LogsQuery',
  })

  const route = useRoute()
  const router = useRouter()
  /** Assigned once the run gate is created below; a page-run marks the id it recorded. */
  const runGate: { markExecuted: (id?: string) => void } = { markExecuted: () => undefined }

  /** A run records its own id so the URL is runnable (reload / copy); the gate must not re-run it. */
  function recordRunId(): string | undefined {
    if (typeof route.query.queryId === 'string') return undefined
    const id = mintQueryId()
    runGate.markExecuted(id)
    return id
  }
  const { t } = useI18n()
  const isLogsQueryRoute = () => route.name === 'log-query'
  const timeRange = useTimeRange()
  const { rangeTime, time, timeRangeValues } = timeRange

  const builder = useSqlBuilderHook({
    timeRangeValues,
    // Text mode has no DB selector; start it on the same per-signal DB as the builder.
    defaultFormState: { database: getSignalDatabase('logs') },
  })
  const { builderFormState, addFilterCondition, generateSql, defaultFormState } = builder

  const textEditor = useTextEditorState()

  const {
    editorType,
    executeQuery,
    loadMore,
    exportToCSV,
    queryState,
    loading: queryLoading,
    loadingMore,
    loadMoreFailed,
    limitNotice,
    returnedCount,
    hasMore,
    columns,
    rows,
    totalRowCount,
  } = useQueryExecution(builder, textEditor, timeRange, true)
  // 5. URL sync
  const urlSync = useQueryUrlSync({
    builderFormState,
    textEditorState: textEditor.textEditorState,
    timeRange,
    editorType,
  })

  const { initializeFromQuery, updateQueryParams } = urlSync
  initializeFromQuery()

  // Local UI state — shared with drilldown logs detail table.
  const {
    mergeColumn,
    showKeys,
    compactRows,
    wrap,
    size,
    columnMode,
    columnModeKey,
    hiddenColumnsFor,
    displayedColumnsFor,
    orderedColumnsFor,
    setColumnLayout,
    setVisibleColumns,
    setColumnOrder,
  } = useLogsTablePrefs(() => queryState.table || '')

  const columnNames = computed(() => columns.value.map((column) => column.name))
  // Use the same time index for the pinned column and the row detail action.
  const timestampColumn = computed(() => {
    const ts = queryState.tsColumn
    if (ts?.name) return columns.value.find((column) => column.name === ts.name) ?? ts
    return columns.value.find((column) => column.data_type?.toLowerCase().includes('timestamp')) ?? null
  })
  const timestampColumnName = computed(() => timestampColumn.value?.name || '')
  // VXE resets the scroll position when the column definitions are rebuilt on append.
  const pinnedColumnFields = computed(() => (timestampColumnName.value ? [timestampColumnName.value] : []))
  // A `trace_id` column makes every value a link to the Trace detail page. The log row only
  // claims a trace (no foreign key), so existence is checked by the detail page itself.
  const traceIdColumn = computed(() => findTraceIdColumn(columns.value))

  // Trace detail opens as a drawer over this page, so the Logs Query stays mounted. The drawer
  // state lives in the URL query (not the path), so a refresh reopens it next to the list.
  const {
    traceId: traceDrawerId,
    target: traceDrawerTarget,
    open: openTraceDrawer,
    close: closeTraceDrawer,
  } = useTraceDrawerUrlSync('log-query')

  /**
   * Publish the table this page just queried, so the Traces Query page reads the same trace
   * table from the Logs → trace link. Code mode has no SQLBuilder, so this is the only writer
   * in that mode. Any defaulting (first table in the list) stays inside the page, never in the
   * link: the link only follows what the page published.
   */
  function publishQueryTable() {
    if (!queryState.table || !queryState.database) return
    writeQueryTable(LOGS_QUERY_STORAGE_KEY, queryState.database, queryState.table)
  }

  function openTrace(traceId: string, row?: Record<string, unknown>) {
    const id = String(traceId || '').trim()
    if (!id) return
    const anchor = timestampColumnName.value ? row?.[timestampColumnName.value] : undefined
    const target = resolveTraceDetailTarget(anchor)
    if (!target) {
      Message.warning(t('logsQuery.traceNoTable', { page: t('menu.dashboard.traces') }))
      return
    }
    openTraceDrawer(id, target)
  }

  // Shown when the trace has no spans in the target table: says where to pick the table.
  const traceEmptyText = computed(() => {
    const target = traceDrawerTarget.value
    if (!target) return undefined
    const label = target.database ? `${target.database}.${target.table}` : target.table
    return t('logsQuery.traceNotFound', { target: label, page: t('menu.dashboard.traces') })
  })

  const selectableColumnNames = computed(() => columnNames.value.filter((name) => name !== timestampColumnName.value))
  // DataGrid always pins ts via tsColumn; stored layout covers selectable columns only.
  const visibleColumnNames = computed(() => {
    const ts = timestampColumnName.value
    const selectable = displayedColumnsFor(selectableColumnNames.value)
    return ts ? [ts, ...selectable.filter((name) => name !== ts)] : selectable
  })
  const visibleSelectableColumnNames = computed(() => displayedColumnsFor(selectableColumnNames.value))
  // Panel order covers hidden columns too, so their order can be dragged and kept.
  const orderedSelectableColumnNames = computed(() => orderedColumnsFor(selectableColumnNames.value))
  const hiddenColumnCount = computed(() => hiddenColumnsFor(selectableColumnNames.value).length)

  function onPanelOrder(names: string[]) {
    setColumnLayout(selectableColumnNames.value, names, visibleSelectableColumnNames.value)
  }

  function onPanelVisible(names: string[]) {
    setVisibleColumns(selectableColumnNames.value, names)
  }

  function handleColumnOrderChange(fields: string[]) {
    setColumnOrder(selectableColumnNames.value, fields)
  }

  const chartContainerRef = ref()
  const refresh = ref(false)
  function handleQuery(newQuery: boolean | MouseEvent = true) {
    // A query can still be in flight when the user navigates away. Its completion must
    // not replace the next route's query params with this page's builder state.
    if (!isLogsQueryRoute()) return

    // If called from click event, newQuery will be a MouseEvent, so default to true
    const isNewQuery = typeof newQuery === 'boolean' ? newQuery : true

    executeQuery(isNewQuery).then(() => {
      if (!isLogsQueryRoute()) return
      if (isNewQuery) {
        updateQueryParams(recordRunId())
        publishQueryTable()
      }
    })

    nextTick(() => {
      chartContainerRef.value?.triggerCurrentChartQuery()
    })
  }

  function builderReady() {
    if (editorType.value === 'builder') {
      return Boolean(builderFormState.table && builderFormState.tsColumn)
    }
    return Boolean(textEditor.textEditorState.sql && textEditor.textEditorState.tsColumn)
  }

  // Guide / share links: execute when URL carries queryId (hydrate stays in useQueryUrlSync).
  runGate.markExecuted = useUrlQueryRun({
    canExecute: () => isLogsQueryRoute() && builderReady(),
    onExecute: () => handleQuery(true),
  }).markExecuted

  // Export modal state
  const exportModalVisible = ref(false)
  const exportSqlText = ref('')

  async function exportSql() {
    if (!queryState.sql || !queryState.table) {
      return
    }

    // Get current SQL with time placeholders replaced
    const currentTimeRanges = timeRange.timeRangeValues.value
    const currentSql = replaceTimePlaceholders(queryState.sql, currentTimeRanges)

    // Set modal state with SQL (ExportModal will handle formatting and limit extraction)
    exportSqlText.value = currentSql
    exportModalVisible.value = true
  }

  async function handleExportConfirm(limit: number, formattedSql: string) {
    try {
      await exportToCSV(limit)
      exportModalVisible.value = false
    } catch (error) {
      console.error('Export failed:', error)
    }
  }

  // Live query logic
  let refreshTimeout: number | undefined = -1
  function mayRefresh() {
    if (refresh.value) {
      handleQuery(false)
      refreshTimeout = window.setTimeout(() => {
        mayRefresh()
      }, 3000)
    } else {
      clearTimeout(refreshTimeout)
    }
  }

  watch(refresh, (newValue) => {
    if (newValue) {
      mayRefresh()
    } else {
      clearTimeout(refreshTimeout)
    }
  })

  // Stop Live polling when leaving the page.
  onBeforeUnmount(() => {
    clearTimeout(refreshTimeout)
  })

  // Chart/row logic
  function handleTimeRangeUpdate(newTimeRange) {
    time.value = 0 // Switch to custom mode
    rangeTime.value = newTimeRange
    executeQuery()
    nextTick(() => {
      chartContainerRef.value?.triggerCurrentChartQuery()
    })
  }

  function handleFilterConditionAdd({ columnName, operator, value }) {
    addFilterCondition(columnName, operator, value)
  }

  function handleSqlInfoUpdate(sqlInfo) {
    Object.assign(textEditor.textEditorState, sqlInfo)
  }
</script>

<style lang="less">
  @import '@/assets/style/query-layout.less';
</style>
