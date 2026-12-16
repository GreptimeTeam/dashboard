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
        .info
          .start-time
            | {{ log.startTime }}
          .tag
            .danger-color(v-if="log.error") [error]
            .accent-color(v-else) [info]
          a-popover(
            v-if="log.error && allowCodePopover"
            position="tl"
            content-class="ingest-log-tooltip"
            :content="log.error"
          )
            .log-error-text {{ log.error }}
          .log-error-text(v-else-if="log.error") {{ log.error }}
          .log-summary(v-if="log.message")
            span.log-message {{ log.message }}
            .total-time(v-if="!log.error")
              | {{ `in ${log.networkTime} ms` }}
          a-popover(v-if="!simple && log.codeTooltip && allowCodePopover" position="tl" content-class="code-tooltip")
            template(#content)
              div(v-if="log.type !== 'promql'") {{ log.codeTooltip }}
              a-list(
                v-else
                size="small"
                :split="false"
                :bordered="false"
              )
                a-list-item(v-for="(value, name) in log.promInfo")
                  span.width-35 {{ name }}
                  a-typography-text.ml-4(code) {{ value }}
            .code-info(v-if="log.type === 'sql' || log.type === 'promql'") {{ log.codeInfo }}
            .file-info(v-else) {{ log.codeInfo }}
          template(v-else-if="!simple && log.codeInfo")
            .code-info(v-if="log.type === 'sql' || log.type === 'promql'") {{ log.codeInfo }}
            .file-info(v-else) {{ log.codeInfo }}
</template>

<script lang="ts" name="Log" setup>
  import type { Log } from '@/types/log'

  const props = defineProps({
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
    white-space: pre-wrap;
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

  .start-time {
    flex: 0 0 auto;
    font-size: var(--gpt-font-sm);
    white-space: nowrap;
  }

  .tag {
    flex: 0 0 auto;
    width: 37px;
  }

  .log-error-text,
  .log-summary {
    flex: 1 1 auto;
    min-width: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .log-error-text {
    color: var(--danger-color);
  }

  .log-message {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .arco-card.log {
    border-radius: 0;
    background: transparent;
  }

  :deep(.arco-list-item-main) {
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
    border-bottom: 1px solid var(--border-color);
  }

  :deep(.arco-list-item:not(:last-child)) {
    border-color: var(--border-color);
  }
  :deep(.arco-list) {
    border-radius: 0;
    font-size: var(--gpt-font-base);
    color: var(--main-font-color);
  }

  .total-time {
    display: inline-block;
    margin-left: 3px;
    background: var(--th-bg-color);
    border-radius: var(--gpt-radius-sm);
    padding: 0 4px;
    min-width: max-content;
    white-space: nowrap;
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
