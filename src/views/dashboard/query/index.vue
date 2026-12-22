<template lang="pug">
a-layout.new-layout.new-layout--workspace.table-query-container(:class="{ 'query-layout--focus': focusMode }")
  a-resize-box(
    v-model:width="sidebarWidth"
    :class="{ 'hide-sider': focusMode }"
    :directions="['right']"
    :style="{ 'min-width': '100px', 'max-width': '40vw' }"
  )
    a-layout-sider(style="height: 100%" :width="actualSidebarWidth")
      TableManager(:databaseList="databaseList")
  a-layout-content.layout-content.has-panel
    a-space.layout-space(direction="vertical" fill :size="0")
      a-space.editor-space(
        align="start"
        fill
        direction="vertical"
        :size="0"
      ) 
        .editor-block(v-show="!focusMode")
          Editor(:focus-mode="focusMode")
        ExecutionStrip(
          v-show="!focusMode"
          :logs="session.queryLogs.value"
          :active-statement-index="session.activeStatementIndex.value"
          :active-result-key="session.activeResultKey.value"
          :log-focus="session.logFocus.value"
          :visible="true"
        )
        .query-results-panel
          DataView(
            v-if="!!session.results.value?.length || session.explainResults.value.length > 0"
            :focus-mode="focusMode"
            @toggle-focus-mode="toggleFocusMode"
          )
          .data-view-placeholder(v-else)
            a-empty(:description="$t('dashboard.queryResultsEmpty')")
              template(#image)
                svg.icon-32.query-results-empty-icon
                  use(href="#tableview")
</template>

<script lang="ts" setup name="query">
  import { useMagicKeys, useActiveElement } from '@vueuse/core'
  import { useRoute } from 'vue-router'
  import { useQueryFocusMode } from '@/composables/use-query-focus-mode'
  import useUiPref from '@/composables/use-ui-pref'
  import useUrlQueryRun from '@/hooks/use-url-query-run'
  import { decodeMaybeEncoded } from '@/utils/query-url'
  import { findExecutedSqlProvenance } from '@/utils/sql'
  import { provideQuerySession } from './use-query-session'
  import ExecutionStrip from './execution-strip.vue'

  defineOptions({
    name: 'Query',
  })

  const { s, q, escape } = useMagicKeys()
  const activeElement = useActiveElement()
  const appStore = useAppStore()
  const { databaseList, database } = storeToRefs(useAppStore())
  const route = useRoute()
  const originalDatabase = ref<string | undefined>(undefined)
  const { queryType, codes, runQuery, inputFromNewLineToQueryCode, sqlView } = useQueryCode()
  const session = provideQuerySession()
  const focusMode = useQueryFocusMode()

  const sidebarWidth = useUiPref('querySidebarWidth', 228)

  /** `?sql=` payload — same deep-link as before; `queryId` replaces `tourApply` as the run trigger. */
  const routeSql = computed(() => {
    const raw = route.query.sql
    if (typeof raw !== 'string' || !raw) return ''
    return decodeMaybeEncoded(raw).trim()
  })

  function syncRouteSqlToEditor() {
    const sql = routeSql.value
    if (!sql) return
    queryType.value = 'sql'
    const existing = (codes.value.sql || '').trimEnd()
    // Same statement already in the editor (exact or last block) — do not append again.
    if (existing === sql || existing.endsWith(`\n${sql}`)) return
    try {
      if (sqlView.value) {
        inputFromNewLineToQueryCode(sql, 0)
        return
      }
    } catch {
      // Editor not ready — seed codes for v-model.
    }
    codes.value.sql = existing ? `${existing}\n${sql}` : sql
  }

  // `?sql=` is URL state only: it fills the editor. Execution needs a `queryId` in the URL.
  watch(routeSql, syncRouteSqlToEditor, { immediate: true })

  useUrlQueryRun({
    canExecute: () => Boolean(routeSql.value),
    onExecute: async () => {
      const sql = routeSql.value
      syncRouteSqlToEditor()
      await nextTick()
      // URL/Guide runs execute SQL that may have been appended to existing
      // editor content; map it back to the editor statement range so the
      // result can still reveal the source SQL.
      const doc = sqlView.value?.state.doc.toString() ?? codes.value.sql
      const provenance = findExecutedSqlProvenance(doc, sql)
      const res = await runQuery(sql, 'sql', false, undefined, 'url-sql', provenance)
      if ((res as { cancelled?: boolean })?.cancelled) return
      if (res?.results?.length) session.appendResults(res.results)
      if (res?.log) session.appendLog(res.log)
    },
  })

  watch(sidebarWidth, (newWidth) => {
    if (newWidth < 100) {
      sidebarWidth.value = 100
    }
  })

  const actualSidebarWidth = computed(() => {
    const minWidth = 180
    const maxWidth = window.innerWidth * 0.4
    return Math.max(minWidth, Math.min(sidebarWidth.value, maxWidth))
  })

  const toggleFocusMode = () => {
    focusMode.value = !focusMode.value
  }

  const exitFocusMode = () => {
    focusMode.value = false
  }

  watch(s, (v) => {
    if (
      activeElement.value?.tagName !== 'INPUT' &&
      activeElement.value?.tagName !== 'TEXTAREA' &&
      !activeElement.value?.classList?.contains('cm-content')
    )
      queryType.value = 'sql'
  })
  watch(q, (v) => {
    if (
      activeElement.value?.tagName !== 'INPUT' &&
      activeElement.value?.tagName !== 'TEXTAREA' &&
      !activeElement.value?.classList?.contains('cm-content')
    )
      queryType.value = 'promql'
  })

  watch(escape, (v) => {
    if (v && focusMode.value) {
      exitFocusMode()
    }
  })
  watch([() => session.results.value.length, () => session.explainResults.value.length], ([resultLen, explainLen]) => {
    if (focusMode.value && resultLen + explainLen === 0) {
      exitFocusMode()
    }
  })

  onActivated(async () => {
    originalDatabase.value = database.value
    await appStore.refreshDatabaseList()
  })

  onDeactivated(() => {
    exitFocusMode()
    database.value = originalDatabase.value
    originalDatabase.value = undefined
  })

  onBeforeUnmount(() => {
    exitFocusMode()
  })
</script>

<style lang="less" scoped>
  :deep(.arco-layout-sider-light) {
    box-shadow: none !important;
  }
  .new-layout {
    position: relative;

    :deep(> .arco-layout-content.layout-content.has-panel) {
      height: 100%;
    }
    :deep(.layout-space > .arco-space-item:first-of-type) {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding-left: 0;
    }
  }
  .new-layout.query-layout--focus {
    :deep(> .arco-layout-content.layout-content.has-panel) {
      width: 100%;
      max-width: 100%;
      overflow-x: hidden;
      box-sizing: border-box;
    }
    :deep(.layout-space > .arco-space-item:first-of-type) {
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    :deep(.editor-space > .arco-space-item:first-of-type) {
      display: none !important;
    }
  }
  :deep(.layout-space) {
    height: 100%;
  }
  :deep(.editor-space) {
    padding-top: 0px;
    height: 100%;
    min-height: 0;
    > .arco-space-item {
      width: 100%;
      padding-right: 0;
      > .arco-scrollbar {
        width: 100%;
        > .arco-scrollbar-track-direction-vertical {
          padding-left: var(--gpt-page-padding-x);
        }
      }
      &:nth-of-type(2) {
        flex-shrink: 0;
      }
      &:nth-of-type(3) {
        flex: 1;
        min-height: 0;
        overflow: hidden;
        display: flex;
        flex-direction: column;
      }
    }
  }

  .editor-block {
    width: 100%;
  }

  .query-results-panel {
    flex: 1;
    min-height: 0;
    width: 100%;
    display: flex;
    flex-direction: column;

    :deep(.panel-tabs) {
      flex: 1;
      min-height: 0;
      height: 100%;
    }
  }

  .data-view-placeholder {
    flex: 1;
    min-height: 0;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;

    :deep(.arco-empty) {
      padding: 0;
    }

    :deep(.arco-empty-image) {
      margin-bottom: 12px;
    }

    :deep(.arco-empty-description) {
      color: var(--gpt-text-secondary);
      font-size: var(--gpt-font-base);
    }

    .query-results-empty-icon {
      color: var(--gpt-text-secondary);
    }
  }
</style>
