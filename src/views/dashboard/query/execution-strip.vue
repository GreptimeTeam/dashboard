<template lang="pug">
.execution-strip(v-show="visible")
  .execution-strip__bar
    .execution-strip__main
      template(v-if="displayLog")
        icon-close-circle.execution-strip__icon.danger-color(v-if="isError")
        icon-check-circle.execution-strip__icon.success-color(v-else)
        span.execution-strip__meta(v-if="displayLog.startTime") {{ displayLog.startTime }}
        span.execution-strip__meta(v-if="statementLabel") {{ statementLabel }}
        span.execution-strip__summary(v-if="summaryText" :class="{ 'is-error': isError }") {{ summaryText }}
        span.execution-strip__timing(v-if="timingText" :title="timingDetail") {{ timingText }}
        span.execution-strip__sql(
          v-if="sqlDisplay"
          role="button"
          tabindex="0"
          :title="sqlCopyTitle"
          @click="copySql"
          @keydown.enter.prevent="copySql"
        ) {{ sqlDisplay }}
      span.execution-strip__empty(v-else) {{ $t('dashboard.executionStripEmpty') }}
    .execution-strip__actions
      a-button.gpt-btn-toolbar(
        v-if="sqlFull"
        type="text"
        size="small"
        @click="copySql"
      ) {{ $t('dashboard.copySql') }}
      a-button.gpt-btn-toolbar(
        type="text"
        size="small"
        :disabled="!logs.length"
        @click="expanded = !expanded"
      ) {{ expanded ? $t('dashboard.collapseLog') : $t('dashboard.expandLog') }}
  .execution-strip__history(v-if="expanded && logs.length")
    LogsNew(:logs="logs" :simple="false")
</template>

<script lang="ts" setup>
  import { Message } from '@arco-design/web-vue'
  import { useI18n } from 'vue-i18n'
  import i18n from '@/locale'
  import type { Log, LogStatementRef } from '@/types/log'
  import LogsNew from '@/views/dashboard/modules/logs-new.vue'

  const props = defineProps<{
    logs: Log[]
    activeStatementIndex?: number | null
    /** When a result tab is focused, strip can show that result's log entry. */
    activeResultKey?: number | string | null
    /** Last intent: result tab click vs editor cursor — last write wins. */
    logFocus?: 'result' | 'cursor'
    visible?: boolean
  }>()

  const { t } = useI18n()
  const expanded = ref(false)

  const findByResultKey = (key: number | string) => {
    const withStmt = [...props.logs]
      .reverse()
      .map((log) => ({
        log,
        stmt: log.statements?.find((item) => item.resultKey === key),
      }))
      .find((item) => item.stmt)
    if (withStmt?.stmt) return withStmt

    const withKeys = [...props.logs].reverse().find((log) => log.resultKeys?.includes(key))
    if (withKeys) return { log: withKeys, stmt: undefined }
    return null
  }

  const findByStatementIndex = (index: number) => {
    return [...props.logs]
      .reverse()
      .map((log) => ({
        log,
        stmt: log.statements?.find((item) => item.statementIndex === index),
      }))
      .find((item) => item.stmt)
  }

  /** Follow last user intent (result tab vs cursor); fall back to the other, then latest. */
  const matched = computed((): { log: Log; stmt?: LogStatementRef } | null => {
    if (!props.logs?.length) return null

    const byResult = props.activeResultKey != null ? findByResultKey(props.activeResultKey) : null
    const byCursor = props.activeStatementIndex != null ? findByStatementIndex(props.activeStatementIndex) : null

    if (props.logFocus === 'result') {
      if (byResult) return byResult
      if (byCursor?.stmt) return byCursor
    } else {
      if (byCursor?.stmt) return byCursor
      if (byResult) return byResult
    }

    return { log: props.logs[props.logs.length - 1] }
  })

  const displayLog = computed(() => matched.value?.log || null)
  const activeStmt = computed(() => matched.value?.stmt)

  const isError = computed(() => {
    const log = displayLog.value
    if (!log) return false
    if (log.error) return true
    return activeStmt.value?.status === 'error'
  })

  const statementLabel = computed(() => {
    if (activeStmt.value) return `#${activeStmt.value.statementIndex + 1}`
    if (props.activeStatementIndex == null) return ''
    return `#${props.activeStatementIndex + 1}`
  })

  const summaryText = computed(() => {
    const log = displayLog.value
    if (!log) return ''
    if (log.error) return log.error
    const stmt = activeStmt.value
    if (stmt && stmt.kind === 'select' && stmt.rowCount != null) {
      return i18n.global.tc('dashboard.select', stmt.rowCount, { rowCount: stmt.rowCount })
    }
    if (stmt && stmt.kind === 'affect' && stmt.rowCount != null) {
      return i18n.global.tc('dashboard.affect', stmt.rowCount, { rowCount: stmt.rowCount })
    }
    return log.message || ''
  })

  const sqlFull = computed(() => activeStmt.value?.queryText || displayLog.value?.codeInfo || '')

  /** Full SQL on one line; CSS ellipsis only if the strip runs out of width. */
  const sqlDisplay = computed(() => sqlFull.value.replace(/\s+/g, ' ').trim())

  const sqlCopyTitle = computed(() => {
    if (!sqlFull.value) return ''
    return `${sqlFull.value}\n(${t('dashboard.copySql')})`
  })

  const networkOnlyMs = (log: Log) => {
    const total = log.networkTime ?? 0
    const exec = log.execution_time_ms ?? 0
    return Math.max(0, total - exec)
  }

  const timingText = computed(() => {
    const log = displayLog.value
    if (!log || isError.value || log.networkTime == null) return ''
    return `in ${log.networkTime} ms`
  })

  const timingDetail = computed(() => {
    const log = displayLog.value
    if (!log || log.execution_time_ms == null || log.networkTime == null) return ''
    return [
      t('dashboard.executeTime', { time: log.execution_time_ms }),
      t('dashboard.network', { time: networkOnlyMs(log) }),
    ].join('\n')
  })

  const copySql = async () => {
    const sql = sqlFull.value
    if (!sql) return
    try {
      await navigator.clipboard.writeText(sql)
      Message.success(t('dashboard.copied'))
    } catch {
      Message.error(t('dashboard.copyFailed'))
    }
  }
</script>

<style lang="less" scoped>
  .execution-strip {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    min-width: 0;
    border-bottom: 1px solid var(--gpt-border-default);
    background: var(--gpt-bg-panel);
  }

  .execution-strip__bar {
    display: flex;
    align-items: center;
    gap: 8px;
    box-sizing: border-box;
    min-height: 32px;
    padding: 4px var(--gpt-page-padding-x);
  }

  .execution-strip__main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    line-height: 20px;
    font-size: var(--gpt-font-base);
  }

  .execution-strip__actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0;
    height: 20px;

    :deep(.arco-btn) {
      height: 20px;
      line-height: 20px;
      padding: 0 4px;
    }
  }

  .execution-strip__icon {
    flex-shrink: 0;
    width: 14px;
    height: 14px;
    font-size: 14px;
  }

  .execution-strip__meta,
  .execution-strip__timing {
    flex: 0 0 auto;
    white-space: nowrap;
    color: var(--gpt-text-secondary);
  }

  .execution-strip__summary {
    flex: 0 1 auto;
    max-width: 28%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--gpt-text-primary);

    &.is-error {
      color: var(--danger-color, #f53f3f);
      max-width: 40%;
    }
  }

  .execution-strip__sql {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: var(--gpt-font-base);
    line-height: 20px;
    color: var(--gpt-text-secondary);
    cursor: pointer;

    &:hover {
      color: var(--gpt-text-primary);
    }
  }

  .execution-strip__empty {
    color: var(--gpt-text-muted);
  }

  .execution-strip__history {
    max-height: 28vh;
    overflow: auto;
    border-top: 1px solid var(--gpt-border-default);
  }
</style>
