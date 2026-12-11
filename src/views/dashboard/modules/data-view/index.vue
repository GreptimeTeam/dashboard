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
      span.result-tab-title(:class="{ 'is-related': isResultRelated(result) }")
        span.result-tab-dot(v-if="isResultRelated(result)" aria-hidden="true")
        span {{ resultTabLabel(result) }}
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
        .query-display
          a-popover(
            trigger="click"
            position="bl"
            content-class="code-tooltip"
            :content="result.query"
          )
            a-typography-text.query-text(code :ellipsis="{ rows: 1, css: true }") {{ result.query }}

        .toolbar-actions
          a-space(:size="0")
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

      .result-content
        .table-panel(v-if="getResultView(result.key) === 'table'")
          QueryResultTable(
            column-resizable
            :result-key="result.key"
            :data="tableModelMap[result.key]?.rows || []"
            :columns="tableModelMap[result.key]?.columns || []"
            :displayed-columns="tableModelMap[result.key]?.displayedColumns ?? null"
            :ts-column="tableModelMap[result.key]?.tsColumn || null"
            :show-context-menu="false"
            :wrap-line="wrapLines"
            :size="tableSize"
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
  import { useI18n } from 'vue-i18n'
  import { storeToRefs } from 'pinia'
  import fileDownload from 'js-file-download'
  import { useAppStore } from '@/store'
  import useDataChart from '@/hooks/data-chart'
  import type { PromForm, ResultType } from '@/store/modules/code-run/types'
  import { normalizeRecordsToTableModel } from '@/utils/table-normalizer'
  import type { NormalizedTableModel } from '@/utils/table-normalizer'
  import ExplainTabs from '@/components/explain-tabs/index.vue'
  import { runWithFormat } from '@/services/code-run'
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
    if (activeTabKey.value === key) {
      activeTabKey.value = session.results.value[index]?.key || session.results.value.slice(-1)[0].key
    }
  }

  const tabClick = (key: string | number) => {
    activeTabKey.value = key
    const isResult = session.results.value.some((item) => item.key === key)
    session.activeResultKey.value = isResult ? key : null
  }

  const resultTabLabel = (result: ResultType) => {
    const base = `${t('dashboard.result')} ${Number(result.key) - startKey.value + 1}`
    if (typeof result.statementIndex === 'number') {
      return `${base} · #${result.statementIndex + 1}`
    }
    return base
  }

  /** Mark tabs whose statement matches the editor cursor — never auto-activates the tab. */
  const isResultRelated = (result: ResultType) => {
    const index = session.activeStatementIndex.value
    if (index == null || typeof result.statementIndex !== 'number') return false
    return result.statementIndex === index
  }

  const clearResults = () => {
    startKey.value = session.results.value[0]?.key as number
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

  const exportResultCsv = async (result: ResultType) => {
    if (!result.query?.trim()) return

    exportingKeys.value.add(result.key)
    try {
      const res = await runWithFormat(result.query, result.type, {} as PromForm, 'csvWithNames')
      fileDownload(res as unknown as string, `export_${result.type}_${result.key}_greptimedb.csv`)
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
      acc[String(result.key)] = normalizeRecordsToTableModel(result?.records)
      return acc
    }, {} as Record<string, NormalizedTableModel>)
  })

  watch(
    () => session.results.value.length,
    (len, oldLen) => {
      if (len > oldLen) {
        const newest = session.results.value.slice(-1)[0]
        activeTabKey.value = newest.key
        session.activeResultKey.value = newest.key
      }
    }
  )

  watch(activeTabKey, (key) => {
    if (key == null) {
      session.activeResultKey.value = null
      return
    }
    const isResult = session.results.value.some((item) => item.key === key)
    session.activeResultKey.value = isResult ? key : null
  })

  watch(
    () => session.explainResults.value.length,
    (len, oldLen) => {
      if (len > oldLen && session.explainResults.value.length > 0) {
        activeTabKey.value = session.explainResults.value.slice(-1)[0].key
      }
    },
    { immediate: true }
  )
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
    gap: 6px;
  }

  .result-tab-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--gpt-main-purple, #9a6bff);
    flex-shrink: 0;
  }

  .result-tab-title.is-related {
    color: var(--gpt-text-primary);
  }

  .result-container.gpt-table-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .result-toolbar {
    .query-display {
      flex: 1;
      margin-right: 6px;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 6px;

      :deep(.arco-typography.query-text) {
        margin: 0;
        white-space: nowrap;
        code {
          color: var(--gpt-brand-700);
          background: transparent;
          border-radius: 0;
          padding: 4px 8px;
          font-size: var(--gpt-font-sm);
          font-family: var(--font-mono);
        }
      }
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
