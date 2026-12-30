<template lang="pug">
Teleport(to="body")
  .table-details-anchor(ref="panel" :style="position")
    section.table-details-popover(role="region" :aria-label="$t('dashboard.details')")
      header
        .identity
          strong {{ target.table }}
          small {{ target.database }}
        a-button(
          type="text"
          size="small"
          :aria-label="$t('common.close')"
          @click="emit('close')"
        )
          template(#icon)
            icon-close
      template(v-if="isTable")
        .details-section-title
          strong {{ $t('dashboard.createTable') }}
          a-spin(v-if="ddlLoading" :size="14")
          a-button(
            v-else-if="ddlError"
            type="text"
            size="mini"
            @click="loadDdl()"
          ) {{ $t('common.retry') }}
          TextCopyable(
            v-else-if="ddl"
            size="small"
            :data="ddl"
            :showData="false"
            :copyTooltip="$t('dashboard.copyToClipboard')"
          )
        Codemirror(
          v-if="ddl"
          :model-value="ddl"
          :extensions="extensions"
          :disabled="true"
        )
      .details-section-title
        strong {{ $t('tableMenu.structure') }}
      dl
        dt {{ $t('tableMenu.timeIndex') }}
        dd
          a-spin(v-if="schemaLoading" :size="12")
          a-button(
            v-else-if="schemaError"
            type="text"
            size="mini"
            @click="loadSchema()"
          ) {{ $t('common.retry') }}
          template(v-else) {{ schema?.timeIndex || '—' }}
        template(v-if="isTable")
          dt {{ $t('tableMenu.primaryKey') }}
          dd {{ definition.primaryKey || '—' }}
          dt TTL
          dd {{ definition.ttl || '—' }}
      .details-section-title
        strong {{ $t('tableMenu.statistics') }}
        a-button.load-stats(
          type="text"
          size="mini"
          :loading="statsLoading"
          :disabled="!schema || statsLoading"
          @click="loadStats()"
        )
          | {{ $t(statsError ? 'common.retry' : 'common.refresh') }}
      dl
        dt {{ $t('dashboard.rowCount') }}
        dd {{ stats?.count ?? '—' }}
        template(v-if="schema?.timeIndex")
          dt {{ $t('dashboard.minTime') }}
          dd {{ formatTime(stats?.min) }}
          dt {{ $t('dashboard.maxTime') }}
          dd {{ formatTime(stats?.max) }}
</template>

<script setup lang="ts">
  import {
    onClickOutside,
    onKeyStroke,
    useAsyncState,
    useEventListener,
    useResizeObserver,
    useMutationObserver,
  } from '@vueuse/core'
  import type { CSSProperties } from 'vue'
  import { Codemirror } from 'vue-codemirror'
  import { sql } from '@codemirror/lang-sql'
  import { EditorView } from '@codemirror/view'
  import editorAPI from '@/api/editor'
  import { useDateTimeFormat } from '@/hooks'
  import { loadTableSchema } from '@/services/table-schema'
  import type { TableIdentity } from '@/types/table-schema'
  import { quoteTableIdentity } from '@/utils/sql'
  import { parseTableDefinition, tableStatisticsSql } from '@/utils/table-details'

  const props = defineProps<{
    target: TableIdentity & { anchor: HTMLElement; tableType?: string }
    container: HTMLElement
  }>()
  const emit = defineEmits(['close'])
  const panel = ref<HTMLElement>()
  const position = ref<CSSProperties>({ visibility: 'hidden' })
  const { anchor, database, table, tableType } = props.target
  const identity = { database, table }
  const isTable = tableType === 'BASE TABLE'
  const extensions = [sql(), EditorView.lineWrapping]
  const { formatDateTimeWithMs } = useDateTimeFormat()

  function place() {
    if (!panel.value) return
    const bounds = props.container.getBoundingClientRect()
    const row = anchor.getBoundingClientRect()
    if (
      !props.container.contains(anchor) ||
      anchor.dataset.table !== table ||
      row.bottom <= Math.max(0, bounds.top) ||
      row.top >= Math.min(window.innerHeight, bounds.bottom)
    ) {
      emit('close')
      return
    }
    const { offsetWidth, offsetHeight } = panel.value
    const top = Math.max(8, Math.min(row.top, window.innerHeight - offsetHeight - 8))
    const left = Math.max(8, Math.min(bounds.right + 8, window.innerWidth - offsetWidth - 8))
    // Keep the arrow aligned with the row when the viewport pushes the panel up.
    const arrowY = Math.max(12, Math.min(row.top + row.height / 2 - top, offsetHeight - 12))
    position.value = {
      'top': `${top}px`,
      'left': `${left}px`,
      '--arrow-y': `${arrowY}px`,
      '--arrow-display': left >= bounds.right ? 'block' : 'none',
      'visibility': 'visible',
    }
  }

  onMounted(place)
  useResizeObserver([panel, props.container], place)
  useEventListener(window, 'resize', place)
  useEventListener(window, 'scroll', place, true)
  // Virtual rows can be removed or recycled without changing the sidebar's size.
  useMutationObserver(props.container, place, { childList: true, subtree: true, attributeFilter: ['data-table'] })
  onClickOutside(panel, () => emit('close'))
  onKeyStroke('Escape', () => emit('close'))

  const controller = new AbortController()
  onScopeDispose(() => controller.abort())
  const config = { signal: controller.signal, suppressErrorToast: true }
  const {
    state: schema,
    isLoading: schemaLoading,
    error: schemaError,
    execute: loadSchema,
  } = useAsyncState(() => loadTableSchema(identity), undefined)
  const {
    state: ddl,
    isLoading: ddlLoading,
    error: ddlError,
    execute: loadDdl,
  } = useAsyncState(
    async () => {
      const response = await editorAPI.runSQL(`SHOW CREATE TABLE ${quoteTableIdentity(identity)}`, database, config)
      const row: unknown[] | undefined = response.output[0]?.records?.rows[0]
      const value = String(row?.[1] ?? '').trim()
      if (!value) throw new Error('Missing table definition')
      return value.endsWith(';') ? value : `${value};`
    },
    '',
    { immediate: isTable }
  )
  const definition = computed(() => parseTableDefinition(ddl.value))

  const {
    state: stats,
    isLoading: statsLoading,
    error: statsError,
    execute: loadStats,
  } = useAsyncState(
    async () => {
      if (!schema.value) return undefined
      const response = await editorAPI.runSQL(tableStatisticsSql(schema.value), database, config)
      const records = response.output[0]?.records
      const row: unknown[] | undefined = records?.rows[0]
      if (row?.[0] == null) throw new Error('Missing row count')
      return {
        count: String(row[0]),
        min: row[1],
        max: row[2],
        type: records?.schema.column_schemas[1]?.data_type ?? '',
      }
    },
    undefined,
    { immediate: false, resetOnExecute: false }
  )

  // Wait for the time index, independently of SHOW CREATE TABLE.
  watch(schema, (current) => {
    if (current) loadStats()
  })

  function formatTime(value: unknown) {
    if (value == null || !stats.value) return '—'
    return formatDateTimeWithMs(Number(value), stats.value.type) ?? '—'
  }
</script>

<style scoped lang="less">
  .table-details-anchor {
    position: fixed;
    z-index: 999;
    width: min(420px, calc(100vw - 16px));

    // Keep the arrow outside the scrolling content so it stays fixed to the row.
    &::after {
      content: '';
      display: var(--arrow-display);
      position: absolute;
      top: var(--arrow-y);
      left: 1px;
      width: 10px;
      height: 10px;
      box-sizing: border-box;
      background: var(--color-bg-popup);
      border-left: 1px solid var(--gpt-border-default);
      border-bottom: 1px solid var(--gpt-border-default);
      transform: translate(-50%, -50%) rotate(45deg);
      pointer-events: none;
    }
  }

  .table-details-popover {
    box-sizing: border-box;
    max-height: calc(100vh - 16px);
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--color-bg-popup);
    color: var(--gpt-text-primary);
    font-size: var(--gpt-font-base);
    padding: 14px 16px;
    border: 1px solid var(--gpt-border-default);
    border-radius: var(--gpt-radius-md);
    box-shadow: 0 6px 24px rgba(35, 22, 57, 0.14);

    header,
    .details-section-title {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .identity {
      overflow-wrap: anywhere;
    }
    small {
      display: block;
      margin-top: 4px;
      color: var(--gpt-text-secondary);
    }
    .details-section-title {
      margin: 12px 0 6px;
      min-height: 24px;
    }
    dl {
      display: grid;
      grid-template-columns: min(36%, 134px) minmax(0, 1fr);
      margin: 0;
      border: 1px solid var(--gpt-border-default);
      border-radius: var(--gpt-radius-sm);
      overflow: hidden;
      line-height: 18px;
    }
    dt,
    dd {
      margin: 0;
      padding: 6px 10px;
      overflow-wrap: anywhere;
      &:nth-child(n + 3) {
        border-top: 1px solid var(--gpt-border-default);
      }
    }
    dt {
      color: var(--gpt-text-secondary);
      background: var(--color-fill-1);
      border-right: 1px solid var(--gpt-border-default);
    }
    dd {
      text-align: left;
      font-variant-numeric: tabular-nums;
    }
    :deep(.cm-editor) {
      max-height: min(200px, 30vh);
      font-size: var(--gpt-font-sm);
      border: 1px solid var(--gpt-border-default);
      border-radius: var(--gpt-radius-sm);
    }
    :deep(.cm-scroller) {
      overflow: auto;
    }
  }
</style>
