<template lang="pug">
a-tabs.panel-tabs(
  type="line"
  lazy-load
  editable
  :active-key="activeTabKey"
  :animation="true"
  @tab-click="tabClick"
  @delete="deleteTab"
)
  template(#extra)
    a-space.result-extra(style="margin-right: 12px" :size="8")
      a-popconfirm(
        type="warning"
        cancel-text=""
        :content="$t('dashboard.clearResults')"
        :ok-text="$t('dashboard.clear')"
        @ok="clearResults"
      )
        a-button(status="danger" size="small") {{ $t('dashboard.clear') }}
      a-tooltip(mini :content="focusMode ? $t('dashboard.exitFullSize') : $t('dashboard.fullSizeMode')")
        a-button(type="outline" size="small" @click="emit('toggle-focus-mode')")
          template(#icon)
            svg.icon-16
              use(v-if="!focusMode" href="#zoom")
              use(v-else href="#zoom-out")
  a-tab-pane(
    v-for="(explainResult, idx) in session.explainResults.value"
    :key="explainResult.key"
    closable
    :title="`${$t('dashboard.explain')} ${idx + 1}`"
  )
    ExplainTabs(:data="explainResult")
  a-tab-pane(v-for="(result) of session.results.value" :key="result.key" closable)
    template(#title)
      span.result-tab-title {{ resultTabLabel(result) }}
    .result-container.gpt-table-panel
      .result-toolbar.gpt-results-toolbar(v-if="result.query")
        .view-switch
          a-button-group
            a-button(
              size="small"
              type="outline"
              :title="$t('dashboard.table')"
              :class="{ active: getResultView(result.key) === 'table' }"
              @click="setResultView(result.key, 'table')"
            )
              svg.icon-16
                use(href="#tableview")
            a-button(
              size="small"
              type="outline"
              :title="$t('dashboard.chart')"
              :disabled="!useDataChart(result).hasChart.value"
              :class="{ active: getResultView(result.key) === 'chart' }"
              @click="setResultView(result.key, 'chart')"
            )
              svg.icon-16
                use(href="#chart")
        .toolbar-spacer
        span.result-row-count(:title="resultRowCountTitle(result)") {{ resultRowCountLabel(result) }}
        .toolbar-actions
          a-space(:size="0")
            a-tooltip(mini position="tr" :content="$t('dashboard.showInEditor')")
              a-button(
                v-if="canRevealInEditor(result)"
                type="text"
                size="small"
                @click="revealInEditor(result)"
              )
                template(#icon)
                  icon-location(:size="12")
            a-tooltip(mini position="tr" :content="$t('dashboard.rerunQuery')")
              a-button(
                v-if="result.type === 'sql'"
                type="text"
                size="small"
                :loading="refreshingKeys.has(result.key)"
                @click="refreshSingleResult(result)"
              )
                template(#icon)
                  svg.icon-12
                    use(href="#refresh")
            a-tooltip(mini position="tr" :content="$t('dashboard.exportCSV')")
              a-button(
                type="text"
                size="small"
                :loading="exportingKeys.has(result.key)"
                @click="exportResultCsv(result)"
              )
                template(#icon)
                  svg.icon-12
                    use(href="#derive14")
            a-checkbox(
              v-if="getResultView(result.key) === 'table'"
              v-model="compactRows"
              type="button"
              size="small"
            )
              | {{ $t('dashboard.compactRows') }}
            a-checkbox(v-if="getResultView(result.key) === 'table'" v-model="wrapLines" size="small")
              | {{ $t('dashboard.wrapLines') }}

      a-alert(v-if="result.limitNotice" type="warning") {{ $t(result.limitNotice === 'boundary' ? 'dashboard.boundaryLimit' : 'dashboard.previewLimit', { count: result.records.rows.length }) }}
      .result-content
        .table-panel(v-if="getResultView(result.key) === 'table'")
          QueryResultTable(
            :key="result.refreshCount || 0"
            column-resizable
            :show-column-metadata="result.type === 'sql'"
            :result-key="result.key"
            :data="tableModelMap[result.key]?.rows || []"
            :columns="tableModelMap[result.key]?.columns || []"
            :displayed-columns="displayedColumnsFor(result.key)"
            :ts-column="tableModelMap[result.key]?.tsColumn || null"
            :show-context-menu="false"
            :wrap-line="wrapLines"
            :size="tableSize"
            :has-more="!!result.paging?.hasMore"
            :loading-more="result.paging?.mode === 'time' && !!result.paging.loadingMore"
            :load-more-failed="result.paging?.mode === 'time' && !!result.paging.failed"
            @reach-end="onResultReachEnd(result)"
            @column-order-change="(fields) => onResultColumnOrderChange(result.key, fields)"
          )
        DataChart(
          v-else-if="useDataChart(result).hasChart.value"
          :key="`chart-${result.key}-${result.refreshCount || 0}`"
          :data="result"
          :has-header="false"
        )
</template>

<script lang="ts" name="DataView" setup>
  import { Message } from '@arco-design/web-vue'
  import { IconLocation } from '@arco-design/web-vue/es/icon'
  import { useI18n } from 'vue-i18n'
  import { storeToRefs } from 'pinia'
  import fileDownload from 'js-file-download'
  import { useAppStore } from '@/store'
  import useDataChart from '@/hooks/data-chart'
  import type { ResultType } from '@/store/modules/code-run/types'
  import { normalizeQueryResult } from '@/utils/table-normalizer'
  import type { NormalizedTableModel } from '@/utils/table-normalizer'
  import recordsToCsv from '@/utils/records-to-csv'
  import { primaryTableNameFromSql } from '@/utils/sql'
  import ExplainTabs from '@/components/explain-tabs/index.vue'
  import loadMoreTableQueryResult from '@/hooks/use-table-query-load-more'
  import { useQuerySession } from '@/views/dashboard/query/use-query-session'

  const { t } = useI18n()

  const props = withDefaults(
    defineProps<{
      focusMode?: boolean
    }>(),
    {
      focusMode: false,
    }
  )
  const focusMode = computed(() => props.focusMode)
  const emit = defineEmits<{ 'toggle-focus-mode': [] }>()
  const session = useQuerySession()

  const activeTabKey = ref<string | number>()
  const startKey = ref<number>((session.results.value[0]?.key as number) || 0)
  const refreshingKeys = ref(new Set<string | number>())
  const exportingKeys = ref(new Set<string | number>())
  const resultViewMap = ref<Record<string | number, 'table' | 'chart'>>({})
  const { compactRows } = storeToRefs(useAppStore())
  const tableSize = computed(() => (compactRows.value ? 'mini' : 'medium'))
  const wrapLines = ref(false)
  /** Session-only column order per result tab (not persisted). */
  const columnOrderMap = ref<Record<string, string[]>>({})

  // Add a method to select specific tab
  const selectTab = (key: number | string) => {
    activeTabKey.value = key
  }

  defineExpose({
    selectTab,
  })

  const deleteTab = async (key: number | string) => {
    const explainIndex = session.explainResults.value.findIndex((result) => result.key === key)
    if (explainIndex >= 0) {
      session.removeExplainResult({ key })
      if (activeTabKey.value === key) {
        activeTabKey.value = session.results.value.length
          ? session.results.value.slice(-1)[0].key
          : session.explainResults.value.slice(-1)[0]?.key
      }
      return
    }

    const index = session.results.value.findIndex((result) => result.key === key)
    if (index < 0) return

    if (session.results.value.length === 1) {
      startKey.value = session.results.value[0].key as number
    }
    session.removeResult({ key, type: session.results.value[index].type })
    delete columnOrderMap.value[String(key)]
    if (activeTabKey.value === key) {
      activeTabKey.value = session.results.value[index]?.key || session.results.value.slice(-1)[0].key
    }
  }

  const syncActiveResultKey = (key: string | number | undefined, takeLogFocus = false) => {
    if (key == null) {
      session.activeResultKey.value = null
      return
    }
    const isResult = session.results.value.some((item) => item.key === key)
    session.activeResultKey.value = isResult ? key : null
    if (isResult && takeLogFocus) {
      session.logFocus.value = 'result'
    }
  }

  const tabClick = (key: string | number) => {
    activeTabKey.value = key
    syncActiveResultKey(key, true)
  }

  /** Select a result tab from outside (e.g. clicking its editor gutter status). */
  const selectResultTab = (key: string | number) => {
    if (!session.results.value.some((item) => item.key === key)) {
      return false
    }
    activeTabKey.value = key
    syncActiveResultKey(key, true)
    return true
  }

  session.registerSelectResult(selectResultTab)

  const shortenTableLabel = (name: string, max = 28) => {
    if (name.length <= max) return name
    return `${name.slice(0, max - 1)}…`
  }

  /**
   * Tab ids follow result order, not the source statement: running #2 twice
   * creates two results and must get distinct tab numbers.
   */
  const resultTabNumber = (result: ResultType) => {
    const index = session.results.value.findIndex((item) => item.key === result.key && item.type === result.type)
    if (index >= 0) return index + 1
    const key = Number(result.key)
    return Number.isFinite(key) ? Math.max(1, key - startKey.value + 1) : 1
  }

  const resultTabLabel = (result: ResultType) => {
    const table = result.query ? shortenTableLabel(primaryTableNameFromSql(result.query)) : ''
    const tabNumber = resultTabNumber(result)
    return table ? `${table} · #${tabNumber}` : `${t('dashboard.result')} ${tabNumber}`
  }

  const resultRowCountLabel = (result: ResultType) => {
    const count = result.records?.rows?.length ?? 0
    const unit = t('dashboard.matchingRows')
    if (result.limitNotice === 'preview')
      return t('dashboard.loadedRows', {
        count: (result.paging?.mode === 'client' && result.paging.hasMore
          ? result.paging.visibleRows
          : count
        ).toLocaleString(),
      })
    if (result.paging?.mode === 'time') {
      const total = result.paging.totalRows
      if (total === null) return t('dashboard.loadedRows', { count: count.toLocaleString() })
      return `${count.toLocaleString()} / ${total?.toLocaleString() ?? '…'} ${unit}`
    }
    if (result.paging?.mode === 'client' && result.paging.hasMore) {
      return `${result.paging.visibleRows.toLocaleString()}/${count.toLocaleString()} ${unit}`
    }
    return `${count.toLocaleString()} ${unit}`
  }

  const resultRowCountTitle = (result: ResultType) => resultRowCountLabel(result)

  const canRevealInEditor = (result: ResultType) =>
    result.type === 'sql' && (!!result.sourceRange || typeof result.statementIndex === 'number')

  const revealInEditor = (result: ResultType) => {
    session.revealResultInEditor(result)
  }

  const clearResults = () => {
    startKey.value = session.results.value[0]?.key as number
    columnOrderMap.value = {}
    session.clearAll()
  }

  const refreshSingleResult = async (result: ResultType) => {
    refreshingKeys.value.add(result.key)

    try {
      await session.refreshSingleResult(result)
    } catch (error: any) {
      console.error(error)
    } finally {
      refreshingKeys.value.delete(result.key)
    }
  }

  /** Export already-loaded rows only — never re-run SQL (scroll paging has no full LIMIT). */
  const exportResultCsv = (result: ResultType) => {
    const { records } = result
    if (!records?.schema?.column_schemas?.length) {
      Message.error(t('dashboard.exportCsvFailed'))
      return
    }

    exportingKeys.value.add(result.key)
    try {
      const csv = recordsToCsv(records)
      if (!csv) {
        Message.error(t('dashboard.exportCsvFailed'))
        return
      }
      fileDownload(csv, `export_${result.type}_${result.key}_greptimedb.csv`)
      Message.success(t('dashboard.exportSuccess'))
    } catch (error) {
      console.error(error)
      Message.error(t('dashboard.exportCsvFailed'))
    } finally {
      exportingKeys.value.delete(result.key)
    }
  }

  const getResultView = (resultKey: string | number) => {
    return resultViewMap.value[resultKey] || 'table'
  }

  const setResultView = (resultKey: string | number, view: 'table' | 'chart') => {
    resultViewMap.value[resultKey] = view
  }

  const tableModelMap = computed<Record<string, NormalizedTableModel>>(() => {
    return session.results.value.reduce((acc, result) => {
      acc[String(result.key)] = normalizeQueryResult(result)
      return acc
    }, {} as Record<string, NormalizedTableModel>)
  })

  /** Apply session drag order; keep timestamp first when present. */
  const displayedColumnsFor = (resultKey: string | number): string[] | null => {
    const model = tableModelMap.value[String(resultKey)]
    if (!model) return null
    const base = model.displayedColumns
    const order = columnOrderMap.value[String(resultKey)]
    if (!order?.length) return base

    const available = new Set(base)
    const ordered = order.filter((name) => available.has(name))
    const rest = base.filter((name) => !ordered.includes(name))
    const merged = [...ordered, ...rest]
    const ts = model.tsColumn?.name
    if (ts && merged.includes(ts)) {
      return [ts, ...merged.filter((name) => name !== ts)]
    }
    return merged
  }

  const onResultColumnOrderChange = (resultKey: string | number, fields: string[]) => {
    const ts = tableModelMap.value[String(resultKey)]?.tsColumn?.name
    columnOrderMap.value[String(resultKey)] = ts ? fields.filter((name) => name !== ts) : [...fields]
  }

  const onResultReachEnd = (result: ResultType) => {
    if (!refreshingKeys.value.has(result.key)) loadMoreTableQueryResult(result)
  }

  watch(
    () => session.results.value.length,
    (len, oldLen) => {
      if (len > oldLen) {
        const newest = session.results.value.slice(-1)[0]
        activeTabKey.value = newest.key
        syncActiveResultKey(newest.key, true)
      }
    }
  )

  watch(
    () => session.explainResults.value.length,
    (len, oldLen) => {
      if (len > oldLen && session.explainResults.value.length > 0) {
        activeTabKey.value = session.explainResults.value.slice(-1)[0].key
        syncActiveResultKey(activeTabKey.value)
      }
    },
    { immediate: true }
  )

  watch(activeTabKey, (key) => syncActiveResultKey(key), { immediate: true })
</script>

<style lang="less">
  .data-view-tabs {
    width: 100%;
    .arco-tabs-nav::before {
      background-color: transparent;
    }
    > .arco-tabs-content > .arco-tabs-content-list > .arco-tabs-content-item {
      padding: var(--gpt-section-padding-y) 0;
    }
  }
</style>

<style lang="less" scoped>
  .result-tab-title {
    display: inline-flex;
    align-items: center;
  }

  .result-container.gpt-table-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .result-toolbar {
    .toolbar-spacer {
      flex: 1;
      min-width: 0;
    }

    .result-row-count {
      flex-shrink: 0;
      margin-right: 8px;
      font-size: var(--gpt-font-sm);
      color: var(--gpt-text-secondary);
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }

    .toolbar-actions {
      flex-shrink: 0;
      :deep(.arco-checkbox) {
        font-size: var(--gpt-font-sm);
      }
    }
  }

  .result-content {
    flex: 1;
    min-height: 0;
    overflow: hidden;

    .table-panel {
      height: 100%;
      display: flex;
      flex-direction: column;
      min-height: 0;

      :deep(.query-result-table-container),
      :deep(.paginated-data-table),
      :deep(.data-table-container) {
        flex: 1;
        min-height: 0;
      }

      :deep(.query-result-table-container),
      :deep(.paginated-data-table) {
        height: 100%;
      }
    }
  }

  .arco-tabs.panel-tabs {
    .arco-tabs-content .arco-tabs-content-item {
      height: 100%;
      // TODO: better scrollbar style
      max-height: none;
    }
    :deep(> .arco-tabs-content) {
      > .arco-tabs-content-list > .arco-tabs-content-item {
        padding: 0;
        overflow: hidden;
        .arco-tabs-nav-ink {
          background: transparent;
        }

        .arco-tabs-tab {
          &.arco-tabs-tab-active {
            color: var(--brand-color);
            font-weight: 600;
          }
        }
      }
      .arco-table-th {
        background: var(--gpt-table-head-bg);
        color: var(--gpt-text-primary);
      }
      .arco-table-td {
        border-bottom: 1px solid var(--gpt-border-subtle);
        color: var(--gpt-text-primary);
      }
    }
  }
</style>
