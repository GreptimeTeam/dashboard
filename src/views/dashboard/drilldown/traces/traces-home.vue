<template lang="pug">
a-layout-content.layout-content
  a-card.drilldown-main-pane.gpt-results-pane(:bordered="false")
    .drilldown-home-main
      .traces-home
        .drilldown-toolbar.traces-home-toolbar
          .drilldown-toolbar__left
            span.drilldown-toolbar__group
              span.drilldown-toolbar__label {{ t('dashboard.database') }}
              SignalDatabaseSelect(v-model="tracesDatabase")
            span.drilldown-toolbar__group
              span.drilldown-toolbar__label {{ t('drilldown.traces.tableLabel') }}
              TableSelect.drilldown-table-select(
                signal="traces"
                allow-create
                size="medium"
                :model-value="tracesTable"
                :database="tracesDatabase"
                :placeholder="t('drilldown.traces.tablePlaceholder')"
                @change="onTableChange"
              )
            span.drilldown-toolbar__group
              span.drilldown-toolbar__label {{ t('drilldown.traces.spanScopeLabel') }}
              a-tooltip(:content="spanScopeHint")
                a-radio-group.span-scope-toggle(
                  type="button"
                  size="medium"
                  :model-value="spanScope"
                  @update:model-value="onSpanScopeChange"
                )
                  a-radio(value="root") {{ t('drilldown.traces.spanScopeRoot') }}
                  a-radio(value="all") {{ t('drilldown.traces.spanScopeAll') }}
          .drilldown-toolbar__right
            a-button.trace-logs-settings-trigger(
              v-if="logsManualMappingEnabled"
              type="outline"
              size="medium"
              @click="traceLogsSettingsVisible = true"
            )
              template(#icon)
                icon-settings
              | {{ t('drilldown.traces.logsSettingsShortTitle') }}
            a-input-group.trace-id-search
              a-input.trace-id-input(
                v-model="traceIdDraft"
                allow-clear
                size="medium"
                :placeholder="t('drilldown.traces.traceIdSearchPlaceholder')"
                @press-enter="submitTraceId"
                @clear="clearTraceId"
              )
                template(#prefix)
                  span.trace-id-prefix TID
              a-button(
                type="primary"
                size="medium"
                :disabled="!traceIdDraft.trim()"
                @click="submitTraceId"
              ) {{ t('drilldown.traces.traceIdSearchAction') }}

        a-alert(
          v-if="!tracesTable"
          type="warning"
          show-icon
          :title="t('drilldown.traces.noTableTitle')"
          :description="t('drilldown.traces.noTableDescription')"
        )

        .traces-home-body(v-else)
          .traces-red-main
            .red-triptych
              RedChartPanel(
                v-for="item in redMetricItems"
                :key="item.key"
                :metric="item.key"
                :title="item.label"
                :selected="selectedRedMetric === item.key"
                :color-index="item.colorIndex"
                :height="140"
                @select="ctx.actions.setRedMetric(item.key)"
              )

          a-tabs.traces-home-tabs.panel-tabs(v-model:active-key="activeTab" lazy-load)
            a-tab-pane(key="breakdown" :title="t('drilldown.traces.breakdownTab')")
              .breakdown-tab-pane
                TracesBreakdownGrid(:red-metric="selectedRedMetric")
            a-tab-pane(key="traces" :title="tracesTabTitle")
              .traces-tab-pane
                TraceTable.traces-embed-table(
                  embed-mode
                  :logs-trace-enabled="logsTraceEnabled"
                  :logs-targets="logsTargets"
                  :logs-ambiguous="logsAmbiguous"
                  :data="rows"
                  :columns="columns"
                  :picker-columns="pickerColumns"
                  :default-visible-columns="defaultVisibleColumns"
                  :loading="loading"
                  :total-row-count="totalRowCount"
                  :has-more="!!nextPage"
                  :loading-more="loadingMore"
                  :load-more-failed="loadMoreFailed"
                  :query-state="tableQueryState"
                  @reach-end="loadMore"
                  @trace-click="openTrace"
                  @logs-trace-click="openLogsForTrace"
                  @open-logs-settings="traceLogsSettingsVisible = true"
                  @filter-condition-add="onFilterConditionAdd"
                  @visible-columns-change="onVisibleColumnsChange"
                )
  TraceLogsSettingsModal(v-model:visible="traceLogsSettingsVisible" @saved="onTraceLogsSettingsSaved")
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, shallowRef, watch } from 'vue'
  import { Message } from '@arco-design/web-vue'
  import { useI18n } from 'vue-i18n'
  import { useDrilldownContext } from '@/observability/context'
  import { loadDrilldownSettings } from '@/observability/drilldown-settings'
  import {
    fetchRootSpanList,
    fetchTraceServices,
    hasMissingColumns,
    rootSpanDefaultColumns,
    type RedMetric,
    type RootSpanRow,
    type RootSpanListResult,
  } from '@/observability/adapters/traces'
  import useTraceTablePrefs from '@/observability/use-trace-table-prefs'
  import { isDrilldownFilterOp } from '@/observability/filters'
  import resolveLogsRoles from '@/observability/logs/resolved-roles'
  import { resolveTraceLogsForServices, type TraceLogsTarget } from '@/observability/traces/logs-association'
  import type { ColumnType } from '@/types/query'
  import { isTracesHomeTab } from '@/observability/types'
  import { isSpanScope } from '@/observability/traces/red-queries'
  import useDrilldownKeepAlive from '@/observability/use-drilldown-keep-alive'
  import useDrilldownPanelTab from '@/observability/use-drilldown-panel-tab'
  import useSignalQuery from '@/observability/use-signal-query'
  import { IconSettings } from '@arco-design/web-vue/es/icon'
  import TraceTable from '@/views/dashboard/traces/components/TraceTable.vue'
  import TableSelect from '@/components/table-select/index.vue'
  import TraceLogsSettingsModal from './trace-logs-settings-modal.vue'
  import SignalDatabaseSelect from '../components/signal-database-select.vue'
  import RedChartPanel from './red-chart-panel.vue'
  import TracesBreakdownGrid from './traces-breakdown-grid.vue'

  defineOptions({
    name: 'TracesHome',
  })

  const { t } = useI18n()
  const ctx = useDrilldownContext()
  const { tracesDatabase } = ctx.connection

  const loading = ref(false)
  const rows = shallowRef<RootSpanRow[]>([])
  const nextPage = shallowRef<RootSpanListResult['nextPage']>()
  const loadingMore = ref(false)
  const loadMoreFailed = ref(false)
  const columns = ref<ColumnType[]>([])
  /** Pre-resolved trace → logs routing per service; filled after rows load, consumed at click. */
  const logsTargets = ref<Record<string, TraceLogsTarget>>({})
  const logsAmbiguous = ref<Record<string, string[]>>({})
  /** False when ≤1 associable logs table and no manual mappings — settings entry stays hidden. */
  const logsManualMappingEnabled = ref(false)
  const tracesTable = ref(ctx.semantics.traces.table.value)
  const traceIdDraft = ref('')
  const selectedRedMetric = ctx.ui.redMetric
  const { spanScope } = ctx.ui
  const spanScopeHint = computed(() =>
    t(spanScope.value === 'all' ? 'drilldown.traces.spanScopeAllHint' : 'drilldown.traces.spanScopeRootHint')
  )
  const traceLogsSettingsVisible = ref(false)
  const traceLogsMappingsVersion = ref(0)
  const activeTab = useDrilldownPanelTab({
    tab: ctx.ui.tracesTab,
    setTab: ctx.actions.setTracesTab,
    isTab: isTracesHomeTab,
  })
  const totalRowCount = ref<string>()
  const fetchTotal = shallowRef<RootSpanListResult['fetchTotal']>()

  // Breakdown also preloads the list. Defer its count until the list is visible.
  watch([activeTab, fetchTotal], async ([tab, count], _, onCleanup) => {
    if (tab !== 'traces' || !count || totalRowCount.value !== undefined) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    try {
      const total = await count(controller.signal)
      if (!controller.signal.aborted) totalRowCount.value = total
    } catch {
      // The list and its cursor remain usable when the optional count fails.
    }
  })

  const redMetricItems = computed(() => [
    { key: 'rate' as RedMetric, label: 'Rate', colorIndex: 2 },
    { key: 'errors' as RedMetric, label: 'Errors', colorIndex: 4 },
    { key: 'duration' as RedMetric, label: 'Duration', colorIndex: 3 },
  ])
  const depsKey = () =>
    JSON.stringify([
      ctx.query.refreshKey.value,
      ctx.query.filters.value,
      ctx.query.time.value,
      ctx.query.rangeTime.value[0],
      ctx.query.rangeTime.value[1],
      ctx.semantics.traces.table.value,
      selectedRedMetric.value,
      spanScope.value,
    ])

  const keepAlive = useDrilldownKeepAlive({ deps: depsKey })
  const { isActive: overviewActive } = keepAlive

  /**
   * Route every service once per table load; the click itself is a memory lookup. The
   * service universe is the whole current time window (one DISTINCT query), not just the
   * loaded page — so auto mappings show up in settings for every service at once.
   */
  const resolveServiceTargets = async () => {
    const pageServices = rows.value.map((row) => row.service_name).filter(Boolean)
    const windowServices = await fetchTraceServices(ctx)
    const resolution = await resolveTraceLogsForServices(ctx, [...windowServices, ...pageServices])
    logsTargets.value = resolution.targets
    logsAmbiguous.value = resolution.ambiguous
    logsManualMappingEnabled.value = resolution.manualMappingEnabled
    // Settings has nothing to configure when routing is a no-op — close if still open.
    if (!resolution.manualMappingEnabled) {
      traceLogsSettingsVisible.value = false
    }
  }

  const onTraceLogsSettingsSaved = async () => {
    traceLogsMappingsVersion.value += 1
    await resolveServiceTargets()
  }

  const tracesTabTitle = computed(() => {
    if (selectedRedMetric.value === 'errors') {
      return t('drilldown.traces.erroredTracesTab')
    }
    if (selectedRedMetric.value === 'duration') {
      return t('drilldown.traces.slowTracesTab')
    }
    return 'Traces'
  })

  const tableQueryState = computed(() => ({
    table: ctx.semantics.traces.table.value || '',
    editorType: 'builder' as const,
  }))

  const defaultVisibleColumns = computed(() => rootSpanDefaultColumns(ctx))
  const pickerColumns = computed<ColumnType[]>(() => {
    const schemaNames = ctx.semantics.traces.columns.value
    if (!schemaNames.length) {
      return columns.value
    }
    const types = ctx.semantics.traces.columnTypes.value || {}
    const byName = new Map<string, ColumnType>()
    columns.value.forEach((col) => byName.set(col.name, col))
    schemaNames.forEach((name) => {
      if (!byName.has(name)) {
        byName.set(name, { name, data_type: types[name] || 'String', title: name })
      }
    })
    return Array.from(byName.values())
  })
  const { displayedColumnsFor } = useTraceTablePrefs(() => ctx.semantics.traces.table.value || '', {
    defaultVisible: defaultVisibleColumns,
  })

  watch(
    () => ctx.semantics.traces.table.value,
    (value) => {
      tracesTable.value = value
    }
  )

  watch(
    () => ctx.ui.focusTraceId.value,
    (value) => {
      if (value && value !== traceIdDraft.value) {
        traceIdDraft.value = value
      }
      if (!value) {
        traceIdDraft.value = ''
      }
    },
    { immediate: true }
  )

  /**
   * Single reactive pipeline via useSignalQuery: mounted, keep-alive resume (refreshKey
   * bump) and bind revision waves are all just input changes. Signature dedupe skips
   * readiness flaps; rapid parameter changes drop stale responses via requestId.
   */
  let rowsRequestId = 0

  const loadRows = async (): Promise<void> => {
    if (!overviewActive.value || ctx.ui.focusTraceId.value) {
      return
    }
    rowsRequestId += 1
    const requestId = rowsRequestId
    nextPage.value = undefined
    totalRowCount.value = undefined
    fetchTotal.value = undefined
    loadingMore.value = false
    loadMoreFailed.value = false
    if (!ctx.semantics.traces.table.value) {
      loading.value = false
      rows.value = []
      columns.value = []
      return
    }
    loading.value = true
    try {
      const visibleColumns = displayedColumnsFor(pickerColumns.value.map((col) => col.name))
      const result = await fetchRootSpanList(ctx, {
        redMetric: selectedRedMetric.value,
        columns: visibleColumns,
      })
      if (requestId !== rowsRequestId) {
        return
      }
      rows.value = result.rows
      columns.value = result.columns
      nextPage.value = result.nextPage
      fetchTotal.value = result.fetchTotal
      if (!result.nextPage && result.columns.length) totalRowCount.value = String(result.rows.length)
      await resolveServiceTargets()
    } finally {
      if (requestId === rowsRequestId) {
        loading.value = false
      }
    }
  }

  async function loadMore() {
    if (loading.value || loadingMore.value || !nextPage.value) return
    const requestId = rowsRequestId
    loadingMore.value = true
    loadMoreFailed.value = false
    try {
      const result = await nextPage.value()
      if (requestId !== rowsRequestId) return
      const sameColumns =
        columns.value.length === result.columns.length &&
        columns.value.every(
          (column, index) =>
            column.name === result.columns[index].name && column.data_type === result.columns[index].data_type
        )
      if (!sameColumns) {
        nextPage.value = undefined
        Message.warning(t('drilldown.traces.schemaChanged'))
        return
      }
      rows.value = [...rows.value, ...result.rows]
      nextPage.value = result.nextPage
      if (!result.nextPage && totalRowCount.value === undefined) {
        fetchTotal.value = undefined
        totalRowCount.value = String(rows.value.length)
      }
    } catch (error) {
      if (requestId !== rowsRequestId) return
      console.error('Failed to load more traces', error)
      loadMoreFailed.value = true
    } finally {
      if (requestId === rowsRequestId) loadingMore.value = false
    }
  }

  keepAlive.setResume(() => {
    ctx.actions.triggerRefresh()
  })

  const onSpanScopeChange = (value: string | number | boolean) => {
    if (isSpanScope(value)) {
      ctx.actions.setSpanScope(value)
    }
  }

  const onTableChange = async (table: string) => {
    if (!table || table === ctx.semantics.traces.table.value) {
      return
    }
    await ctx.actions.bindTable('traces', table, { persist: true })
  }

  const openTrace = (payload: string | { traceId: string; timestamp?: unknown }) => {
    const traceId = typeof payload === 'string' ? payload : payload?.traceId
    const fromPayload = typeof payload === 'string' ? undefined : payload?.timestamp
    const fromRow = rows.value.find((row) => String(row.trace_id) === String(traceId || ''))?.timestamp
    ctx.actions.openTraceGantt(String(traceId || ''), { at: fromPayload ?? fromRow })
  }

  // Roles resolve from settings + the runtime map (see resolveLogsRoles), so the "open logs"
  // affordance shows even while the logs field map is still being built.
  const logsTraceEnabled = computed(() => {
    const roles = resolveLogsRoles(ctx)
    const hasOriginalAssociation = Boolean(roles.traceId || roles.trace_id)
    const mappings = loadDrilldownSettings(ctx.connection.tracesDatabase.value).traces.traceLogsMappings ?? []
    void traceLogsMappingsVersion.value // eslint-disable-line no-void -- track settings version
    return hasOriginalAssociation || mappings.length > 0 || Boolean(ctx.semantics.logs.table.value)
  })

  const openLogsForTrace = (payload: string | { traceId: string; service?: string }) => {
    const traceId = typeof payload === 'string' ? payload : payload?.traceId
    const service = typeof payload === 'string' ? '' : payload?.service || ''
    // Pre-resolved at table load (resolveServiceTargets); ambiguous/unknown services fall
    // back to the Logs page binding, with the ambiguity surfaced in the menu.
    const target = service ? logsTargets.value[service] : undefined
    const enhancedTarget =
      target && target.source !== 'current' ? { database: target.database, table: target.table } : undefined
    ctx.actions.openLogsForTrace(String(traceId || ''), enhancedTarget)
  }

  const submitTraceId = () => {
    const trimmed = traceIdDraft.value.trim()
    if (!trimmed) {
      ctx.actions.closeTraceGantt()
      return
    }
    ctx.actions.openTraceGantt(trimmed)
  }

  const clearTraceId = () => {
    ctx.actions.closeTraceGantt()
  }

  const onFilterConditionAdd = (payload: { columnName: string; operator: string; value: unknown }) => {
    const key = payload.columnName?.trim()
    const value = String(payload.value ?? '').trim()
    if (!key || !value) {
      return
    }
    const op = isDrilldownFilterOp(payload.operator) ? payload.operator : '='
    ctx.actions.appendFilter({ key, op, value })
  }

  // 唯一的行加载管线：输入（含 refreshKey 的手动刷新）变化即重跑，immediate 覆盖首载。
  const { reload } = useSignalQuery(ctx, 'traces', {
    enabled: () => overviewActive.value && !ctx.ui.focusTraceId.value,
    params: () => ({ redMetric: selectedRedMetric.value, spanScope: spanScope.value }),
    run: () => loadRows(),
  })

  const onVisibleColumnsChange = (visibleNames: string[]) => {
    if (hasMissingColumns(visibleNames, columns.value)) {
      reload()
    }
  }
</script>

<style scoped lang="less">
  .traces-home {
    display: flex;
    flex: 1 1 0%;
    flex-direction: column;
    gap: 0;
    min-height: 0;
    overflow: hidden;
  }

  .trace-id-search {
    width: 320px;
    max-width: 100%;
  }

  .trace-id-input {
    flex: 1 1 auto;
    min-width: 0;
  }

  .trace-id-prefix {
    font-size: var(--gpt-font-sm);
    font-weight: var(--gpt-font-weight-control);
    color: var(--gpt-text-muted);
  }

  :deep(.arco-alert) {
    width: fit-content;
    max-width: calc(100% - var(--gpt-page-padding-x) * 2);
    margin: var(--gpt-gap-lg) var(--gpt-page-padding-x);
  }

  .traces-home-body {
    display: flex;
    flex: 1 1 0%;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }

  .traces-red-main {
    flex-shrink: 0;
    padding: var(--gpt-gap-lg) var(--gpt-page-padding-x);
    border-bottom: 1px solid var(--gpt-border-default);
  }

  .red-triptych {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--gpt-gap-lg);
  }

  @media (max-width: 900px) {
    .red-triptych {
      grid-template-columns: 1fr;
    }
  }

  .traces-home-tabs {
    flex: 1;
    min-height: 0;
  }

  .traces-home-tabs :deep(.arco-tabs-content) {
    padding: 0;
  }

  .traces-home-tabs :deep(.arco-tabs-content-item) {
    overflow: auto;
    overflow-anchor: none;
  }

  .breakdown-tab-pane {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .traces-tab-pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .traces-embed-table {
    flex: 1;
    min-height: 0;
    border-radius: 0;
    box-shadow: none;

    :deep(> .arco-card-body) {
      padding: 0;
    }

    :deep(> .arco-card-header) {
      padding: var(--gpt-gap-md) var(--gpt-page-padding-x);
      border-bottom: 1px solid var(--gpt-border-default);
      background: var(--gpt-table-toolbar-bg);
    }
  }
</style>
