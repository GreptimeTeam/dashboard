<template lang="pug">
.execution-strip(v-show="visible")
  .execution-strip__bar
    .execution-strip__main
      template(v-if="latestLog")
        icon-close-circle.execution-strip__icon.danger-color(v-if="latestLog.error")
        icon-check-circle.execution-strip__icon.success-color(v-else)
        span.execution-strip__meta(v-if="latestLog.startTime") {{ latestLog.startTime }}
        span.execution-strip__summary(v-if="summaryText" :class="{ 'is-error': !!latestLog.error }") {{ summaryText }}
        span.execution-strip__timing(v-if="timingText" :title="timingDetail") {{ timingText }}
        span.execution-strip__sql(v-if="sqlPreview" :title="latestLog.codeInfo") {{ sqlPreview }}
      span.execution-strip__empty(v-else) {{ $t('dashboard.executionStripEmpty') }}
    .execution-strip__actions
      a-button.gpt-btn-toolbar(
        v-if="latestLog?.codeInfo"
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
  import type { Log } from '@/types/log'
  import LogsNew from '@/views/dashboard/modules/logs-new.vue'

  const props = defineProps<{
    logs: Log[]
    visible?: boolean
  }>()

  const { t } = useI18n()
  const expanded = ref(false)

  const latestLog = computed(() => {
    if (!props.logs?.length) return null
    return props.logs[props.logs.length - 1]
  })

  const summaryText = computed(() => {
    const log = latestLog.value
    if (!log) return ''
    if (log.error) return log.error
    return log.message || ''
  })

  const sqlPreview = computed(() => {
    const log = latestLog.value
    if (!log?.codeInfo) return ''
    const text = log.codeInfo.replace(/\s+/g, ' ').trim()
    if (text.length <= 72) return text
    return `${text.slice(0, 72)}…`
  })

  const networkOnlyMs = (log: Log) => {
    const total = log.networkTime ?? 0
    const exec = log.execution_time_ms ?? 0
    return Math.max(0, total - exec)
  }

  const timingText = computed(() => {
    const log = latestLog.value
    if (!log || log.error || log.networkTime == null) return ''
    return `in ${log.networkTime} ms`
  })

  const timingDetail = computed(() => {
    const log = latestLog.value
    if (!log || log.execution_time_ms == null || log.networkTime == null) return ''
    return [
      t('dashboard.executeTime', { time: log.execution_time_ms }),
      t('dashboard.network', { time: networkOnlyMs(log) }),
    ].join('\n')
  })

  const copySql = async () => {
    const sql = latestLog.value?.codeInfo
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
    flex-shrink: 0;
    white-space: nowrap;
    color: var(--gpt-text-secondary);
  }

  .execution-strip__summary {
    flex-shrink: 0;
    white-space: nowrap;
    color: var(--gpt-text-primary);

    &.is-error {
      color: var(--danger-color, #f53f3f);
      max-width: 40%;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  .execution-strip__sql {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: var(--gpt-font-base);
    line-height: 20px;
    color: var(--gpt-text-secondary);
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
