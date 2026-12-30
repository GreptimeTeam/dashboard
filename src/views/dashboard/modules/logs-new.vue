<template lang="pug">
a-card.log(:bordered="false")
  a-list(
    size="small"
    :hoverable="true"
    :bordered="false"
    :class="{ simple: simple }"
  )
    TransitionGroup(:name="!simple ? 'list' : ''")
      a-list-item(v-for="log of logs" :key="log" :log="log")
        .info(:class="{ 'info--grid': !simple }")
          .log-meta
            span.start-time {{ log.startTime }}
            span.danger-color(v-if="log.error") [error]
            span.accent-color(v-else) [info]
          template(v-if="!simple && log.type === 'sql' && log.error")
            .log-actions
              template(v-if="displaySql(log)")
                a-button.sql-toggle(
                  type="text"
                  size="mini"
                  :aria-expanded="expandedLogs.has(log)"
                  @click="toggleSql(log)"
                )
                  | {{ $t(expandedLogs.has(log) ? 'dashboard.hideSql' : 'dashboard.showSql') }}
                  icon-up(v-if="expandedLogs.has(log)")
                  icon-down(v-else)
                a-button.gpt-btn-toolbar(
                  v-if="expandedLogs.has(log)"
                  type="text"
                  size="mini"
                  :aria-label="$t('dashboard.copySql')"
                  :title="$t('dashboard.copySql')"
                  @click="emit('copySql', displaySql(log))"
                )
                  template(#icon)
                    icon-copy
            .log-details
              .log-error-text {{ log.error }}
              .code-info(v-if="expandedLogs.has(log)") {{ displaySql(log) }}
          template(v-else)
            .log-summary
              a-popover(
                v-if="log.error && allowCodePopover"
                position="tl"
                content-class="ingest-log-tooltip"
                :content="log.error"
              )
                .log-error-text {{ log.error }}
              .log-error-text(v-else-if="log.error") {{ log.error }}
              span.log-message(v-if="log.message") {{ log.message }}
              span.total-time(v-if="!log.error && log.networkTime != null")
                | {{ `in ${log.networkTime} ms` }}
            a-popover(v-if="!simple && log.codeTooltip && allowCodePopover" position="tl" content-class="code-tooltip")
              template(#content)
                div(v-if="log.type !== 'promql'") {{ log.executedSql ?? log.codeTooltip }}
                a-list(
                  v-else
                  size="small"
                  :split="false"
                  :bordered="false"
                )
                  a-list-item(v-for="(value, name) in log.promInfo")
                    span.width-35 {{ name }}
                    a-typography-text.ml-4(code) {{ value }}
              .code-info(v-if="log.type === 'sql' || log.type === 'promql'") {{ log.executedSql ?? log.codeInfo }}
              .file-info(v-else) {{ log.codeInfo }}
            template(v-else-if="!simple && log.codeInfo")
              .code-info(v-if="log.type === 'sql' || log.type === 'promql'") {{ log.executedSql ?? log.codeInfo }}
              .file-info(v-else) {{ log.codeInfo }}
</template>

<script lang="ts" name="Log" setup>
  import type { Log } from '@/types/log'

  const emit = defineEmits<{ (event: 'copySql', sql: string): void }>()
  const expandedLogs = reactive(new WeakSet<Log>())
  const displaySql = (log: Log) => log.executedSql || log.codeInfo || ''

  const toggleSql = (log: Log) => {
    if (expandedLogs.has(log)) expandedLogs.delete(log)
    else expandedLogs.add(log)
  }

  defineProps({
    logs: {
      type: Array as PropType<Log[]>,
    },
    simple: {
      type: Boolean,
      default: false,
    },
    /** When false, SQL/error show inline without hover popovers (execution strip). */
    allowCodePopover: {
      type: Boolean,
      default: true,
    },
  })
</script>

<style lang="less" scoped>
  :deep(.arco-list-content) {
    flex-direction: column-reverse;
    display: flex;
  }

  .code-info {
    flex: 1 1 auto;
    min-width: 0;
    font-family: var(--font-mono);
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .file-info {
    flex: 1 1 auto;
    min-width: 0;
    font-weight: 600;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .info {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    width: 100%;
    min-width: 0;
    line-height: 1.5;
    text-align: left;
  }

  .info--grid {
    display: grid;
    grid-template-columns: 108px 176px minmax(0, 1fr);
    font-variant-numeric: tabular-nums;
  }

  .log-meta,
  .log-summary {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    column-gap: 6px;
  }

  .log-meta {
    font-size: var(--gpt-font-sm);
    column-gap: 4px;
  }

  .start-time {
    white-space: nowrap;
  }

  .log-summary {
    flex: 1 1 auto;
    min-width: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .log-actions {
    display: flex;
    align-items: center;
  }

  .sql-toggle {
    padding: 0;
    gap: 4px;
  }

  .log-details {
    min-width: 0;

    .code-info {
      margin-top: 4px;
    }
  }

  .log-error-text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--danger-color);
  }

  .arco-card.log {
    border-radius: 0;
    background: transparent;
  }

  :deep(.arco-list-item-main) {
    min-width: 0;
    overflow: visible;
    text-overflow: clip;
    white-space: normal;
  }

  :deep(.arco-item-main) {
    width: 100%;
  }

  :deep(.arco-list-small .arco-list-content-wrapper .arco-list-content > .arco-list-item) {
    padding: var(--gpt-toolbar-padding);
  }
  :deep(.arco-list-item) {
    border-bottom: 1px solid var(--gpt-border-default);
  }

  :deep(.arco-list-item:not(:last-child)) {
    border-color: var(--gpt-border-default);
  }
  :deep(.arco-list) {
    border-radius: 0;
    font-size: var(--gpt-font-base);
    color: var(--gpt-text-primary);
  }

  :deep(.arco-list:not(.simple)) {
    min-width: 480px;
  }

  .total-time {
    display: inline-block;
    background: var(--gpt-table-head-bg);
    border-radius: var(--gpt-radius-sm);
    padding: 0 4px;
    overflow-wrap: anywhere;
  }

  .list-move,
  .list-enter-active,
  .list-leave-active {
    transition: all 0.5s ease;
  }

  .list-enter-from,
  .list-leave-to {
    opacity: 0;
    transform: translateX(30px);
  }

  :deep(.simple) {
    height: 32px;
    margin-bottom: 20px;
    .arco-list-item {
      border: none;
      background: var(--danger-bg-color);
      border-radius: var(--gpt-radius-sm);
    }
  }
</style>

<style lang="less">
  .ingest-log-tooltip {
    max-width: 600px;
    font-size: var(--gpt-font-md);
    padding: 6px 10px;
  }
  .arco-popover-popup-content.code-tooltip {
    font-family: var(--font-mono);
    font-size: var(--gpt-font-md);
    padding: 6px 10px;
    white-space: pre-wrap;
    max-width: 600px;
    word-break: break-word;
  }
</style>
