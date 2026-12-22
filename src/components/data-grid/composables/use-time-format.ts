import { computed, h, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Tooltip } from '@arco-design/web-vue'
import { useDashboardTimezone, useDateTimeFormat } from '@/hooks'
import type { ColumnType, TSColumn } from '@/types/query'
import { withColumnMetadata } from '../renderers'
import getCellString from '../utils/cell-text'

/**
 * Timestamp display state: formatted (timezone-aware) vs raw value.
 * The toggle lives in the column header pill and applies to every time column.
 */
export default function useTimeFormat(enabled: () => boolean) {
  const { t } = useI18n()
  const { formatDateTimeWithMs, timezone } = useDateTimeFormat()
  const { timezoneLabel, timezoneFullLabel, showTimezoneLabel } = useDashboardTimezone()

  /** true = formatted timestamp, false = raw value (legacy `tsViewStr`). */
  const tsViewStr = ref(true)
  // Raw values are independent of timezone. An empty timezone still means formatted browser time.
  const formatKey = computed(() => (enabled() && tsViewStr.value ? timezone.value : null))

  /**
   * Time cell text. `formatted` follows the header toggle: raw value when off,
   * timezone-aware string when on (legacy `renderTs` + `changeTsView`).
   */
  function formatTsDisplay(
    value: unknown,
    column: ColumnType | TSColumn | null | undefined,
    formatted = formatKey.value !== null
  ): string {
    if (value == null || value === '') {
      return ''
    }
    const raw = getCellString(value)
    if (!formatted || !column || !('data_type' in column) || !column.data_type) {
      return raw
    }
    // API / JSON may yield string nanoseconds — coerce before converting units.
    const numeric = typeof value === 'number' ? value : Number(value)
    if (!Number.isFinite(numeric)) {
      return raw
    }
    return formatDateTimeWithMs(numeric, column.data_type) || raw
  }

  function changeTsView() {
    tsViewStr.value = !tsViewStr.value
  }

  /**
   * Header pill for time columns.
   * `toggle: false` keeps the semantic timestamp look without click/tooltip.
   */
  function renderTsHeader(title: string, metadata?: ColumnType) {
    const toggle = enabled()
    const pill = h(
      'span',
      {
        class: ['gpt-semantic-th', 'timestamp', 'dg-ts-th', toggle ? null : 'dg-ts-th--static'].filter(Boolean),
        onClick: toggle
          ? (event: MouseEvent) => {
              event.stopPropagation()
              changeTsView()
            }
          : undefined,
      },
      [
        !metadata || metadata.semantic_type === 'TIMESTAMP'
          ? h('svg', { class: 'icon-12' }, [h('use', { href: '#time-index' })])
          : null,
        h('span', { class: 'gpt-semantic-th-text' }, title),
        toggle && tsViewStr.value && showTimezoneLabel.value
          ? h('span', { class: 'gpt-semantic-th-tz' }, timezoneLabel.value)
          : null,
      ]
    )

    const hint = tsViewStr.value
      ? `${timezoneFullLabel.value} · ${t('dashboard.showTimestamp')}`
      : t('dashboard.formatTimestamp')
    if (metadata) return withColumnMetadata(metadata, pill, toggle ? hint : undefined)
    if (!toggle) return pill
    return h(Tooltip, { position: 'top', content: hint }, { default: () => pill })
  }

  return { formatKey, formatTsDisplay, renderTsHeader }
}
