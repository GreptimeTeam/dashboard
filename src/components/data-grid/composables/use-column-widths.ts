import { ref, watch, type Ref, type Slots } from 'vue'
import type { ColumnType } from '@/types/query'
import { isJsonDataType } from '@/utils/json-display'
import type { TableData } from '../types'
import {
  areWidthRulesEqual,
  computeColumnWidthRules,
  scaleWidthsToContainer,
  type LeftoverStrategy,
} from '../utils/column-widths'

export default function useColumnWidths(options: {
  props: { showColumnMetadata?: boolean; size: string; fitContainer: boolean; leftoverStrategy: LeftoverStrategy }
  slots: Slots
  layoutFields: Ref<string[]>
  flexFields: Ref<string[]>
  displayData: Ref<TableData[]>
  pageSourceData: Ref<TableData[]>
  displayDataAppended: Ref<boolean>
  isTimeField: (field: string) => boolean
  resolveColumn: (field: string) => ColumnType | undefined
  formatTsDisplay: (value: unknown, column: ColumnType | undefined, formatted: boolean) => string
  hostWidth: Ref<number>
  scrollbarSize: number
  fontSize: () => number
}) {
  const {
    props,
    slots,
    layoutFields,
    flexFields,
    displayData,
    pageSourceData,
    displayDataAppended,
    isTimeField,
    resolveColumn,
    formatTsDisplay,
    hostWidth,
    scrollbarSize,
  } = options
  /**
   * Advance widths as a fraction of the cell font size, measured on 14px Geist:
   *
   *   lowercase / punctuation  7.2px  (0.52em)
   *   digits / uppercase       8.8px  (0.63em)   ← hex ids, enums, timestamps
   *   CJK / full-width        13.9px  (1.00em)
   *
   * A single factor cannot cover all three: fitting lowercase made 32-char trace
   * ids clip, fitting ids wasted ~30% on timestamp columns. Ratios scale with the
   * font so `size="mini"` (12px) also works.
   */
  const NARROW_CHAR_RATIO = 0.52
  const WIDE_CHAR_RATIO = 0.63
  const CJK_CHAR_RATIO = 1
  /** Uniform cell pad × 2 (+4px buffer); edge columns add extra via CSS. */
  const ESTIMATED_CELL_PADDING_PX = 18
  /**
   * Extra room for slot decorations: context-menu icon (12px) + flex gap (4px) +
   * slack. Slot content can be wider than its text (buttons, icons), and the slot
   * renderer caps itself at 100% width, so under-allocating clips it.
   */
  /** Floor for slot columns: pills and single buttons fit at this width. */
  const SLOT_MIN_WIDTH_PX = 120
  const SLOT_DECORATION_PX = 28
  const ESTIMATED_MAX_WIDTH_PX = 600
  const ESTIMATED_MIN_WIDTH_PX = 60
  /**
   * Header weight 600 is slightly wider than body ratios. Keep a small overshoot
   * (legacy DataTable virtual used `8*len+32`, typically a few px over DOM).
   */
  const HEADER_WEIGHT_SLACK = 1.08
  /**
   * Floor for time columns: formatted `YYYY-MM-DD HH:mm:ss.SSS` (~176px text at
   * 14px Geist) + cell pad + first/last edge pad (dg-edge-*-16px). Legacy 200px
   * clipped the last column; 190px page widths clipped every time column.
   */
  const TIME_COLUMN_MIN_WIDTH_PX = 220
  /** Canonical formatted sample so empty / null rows still size for the toggle. */
  const TIME_FORMAT_SAMPLE = '2020-12-31 23:59:59.999'
  /** Pill padding (L+R) on `.gpt-semantic-th`. */
  const HEADER_PILL_PAD_PX = 12
  /** JSON header dropdown affordance. */
  const HEADER_JSON_ACTION_PX = 14
  /** Matches legacy `measureCellNaturalWidth` +4 anti-ellipsis buffer. */
  const WIDTH_ELLIPSIS_BUFFER_PX = 4
  // Full-width ranges: CJK, Hangul, Hiragana/Katakana, full-width forms.
  const CJK_CHARS = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/g
  const WIDE_CHARS = /[0-9A-Z]/g

  /** Content width estimate in px for one cell string (no DOM reads). */
  function estimateTextWidthPx(text: string, fontSizePx: number): number {
    const cjk = text.match(CJK_CHARS)?.length ?? 0
    const wide = text.match(WIDE_CHARS)?.length ?? 0
    const narrow = Math.max(0, text.length - cjk - wide)
    const em = narrow * NARROW_CHAR_RATIO + wide * WIDE_CHAR_RATIO + cjk * CJK_CHAR_RATIO
    return Math.ceil(em * fontSizePx + ESTIMATED_CELL_PADDING_PX)
  }

  /**
   * Header floor: title text (+ light pill chrome). Same for empty and non-empty —
   * body cells can only widen further. Time columns keep the legacy 200px floor.
   */
  function estimateHeaderWidthPx(field: string, meta: ColumnType | undefined, fontSizePx: number): number {
    if (isTimeField(field)) {
      return TIME_COLUMN_MIN_WIDTH_PX
    }
    const title = meta?.title || field
    let px = Math.ceil(estimateTextWidthPx(title, fontSizePx) * HEADER_WEIGHT_SLACK)
    if (meta && isJsonDataType(meta.data_type)) {
      px += HEADER_PILL_PAD_PX + HEADER_JSON_ACTION_PX
    } else if (meta?.semantic_type && !props.showColumnMetadata) {
      px += HEADER_PILL_PAD_PX
    }
    if (props.showColumnMetadata && meta?.semantic_type === 'TAG') px += 16
    return px
  }

  /**
   * Per-column widths derived from the display strings — no DOM reads.
   *
   * Widths used to come from VXE's `calcColumnAutoWidth`, which is
   * O(columns × cells) because it queries the whole table once per column
   * (232 columns spent ~2.7s in a single long task). Estimating from the
   * already-stringified rows costs one string scan per column.
   */
  /**
   * Widths the user dragged, kept for this component's lifetime only.
   *
   * Deliberately **not** persisted: column sets are derived from query results and
   * differ per table/query, so stored widths go stale quickly and would accumulate
   * one entry per table. Keeping them in memory is enough to stop a column rebuild
   * (page change, visibility toggle, new result set) from snapping back.
   */
  const userWidths = ref<Record<string, number>>({})

  function estimateColumnWidths(): Record<string, number> {
    const fields = layoutFields.value
    const rows = displayData.value
    const sourceRows = pageSourceData.value
    const fontSize = options.fontSize()
    const widths: Record<string, number> = {}
    fields.forEach((field) => {
      // Columns with a parent slot carry decorations (link buttons, context-menu
      // icons, gaps) that raw text width does not account for — and their content
      // may not be text at all (pills, action buttons), in which case content is
      // only the header. Floor them so controls are never clipped.
      const hasSlot = Boolean(slots[`column-${field}`])
      const decoration = hasSlot ? SLOT_DECORATION_PX : 0
      const floor = hasSlot ? SLOT_MIN_WIDTH_PX : ESTIMATED_MIN_WIDTH_PX
      const meta = resolveColumn(field)

      // Flex absorbers only need a floor — leftover viewport fills the rest.
      // Measuring full SQL / long text as minWidth would force horizontal scroll.
      const isFlex = Boolean((meta as (ColumnType & { flex?: boolean }) | undefined)?.flex)
      let contentPx = estimateHeaderWidthPx(field, meta, fontSize)
      if (!isFlex) {
        if (isTimeField(field)) {
          // Always cover the formatted sample — empty/null cells and undersized
          // page `width` hints must not leave the column too narrow for the toggle.
          contentPx = Math.max(contentPx, estimateTextWidthPx(TIME_FORMAT_SAMPLE, fontSize))
          // Size for BOTH raw and formatted text so the format toggle does not
          // shrink/clip the column.
          for (let i = 0; i < sourceRows.length; i += 1) {
            const value = sourceRows[i][field]
            const raw = formatTsDisplay(value, meta, false)
            const formatted = formatTsDisplay(value, meta, true)
            contentPx = Math.max(
              contentPx,
              estimateTextWidthPx(raw, fontSize),
              estimateTextWidthPx(formatted, fontSize)
            )
          }
        } else {
          // Widest body string wins — *not* the longest one (digit-heavy ids are
          // wider than lowercase of the same length).
          for (let i = 0; i < rows.length; i += 1) {
            const text = rows[i][field]
            if (typeof text === 'string') {
              contentPx = Math.max(contentPx, estimateTextWidthPx(text, fontSize))
            }
          }
        }
      }

      const estimated = isFlex
        ? Math.max(floor, contentPx + decoration + WIDTH_ELLIPSIS_BUFFER_PX)
        : Math.min(ESTIMATED_MAX_WIDTH_PX, Math.max(floor, contentPx + decoration + WIDTH_ELLIPSIS_BUFFER_PX))
      // Page-declared `width` (Actions) must reserve space before fit-scale; otherwise
      // a uniform shrink is undone when buildVxeColumns re-applies the explicit px.
      const explicitWidth = typeof meta?.width === 'number' && meta.width > 0 ? meta.width : null
      widths[field] = explicitWidth != null ? Math.max(estimated, explicitWidth) : estimated
    })
    // Lock only non-absorber explicit widths (e.g. Flow Actions with flex on
    // `comment`). Proportional pages treat every column as an absorber — scale
    // them all (explicit px is already a pre-scale floor above).
    const lockedFields = props.fitContainer
      ? fields.filter((field) => {
          const meta = resolveColumn(field)
          if (!(typeof meta?.width === 'number' && meta.width > 0)) return false
          const isFlex = Boolean((meta as ColumnType & { flex?: boolean }).flex)
          if (isFlex) return false
          if (flexFields.value.length > 0) return !flexFields.value.includes(field)
          if (props.leftoverStrategy === 'proportional') return false
          if (props.leftoverStrategy === 'last-column') {
            return field !== fields[fields.length - 1]
          }
          return true
        })
      : null
    const fitted = props.fitContainer
      ? scaleWidthsToContainer(
          fields,
          widths,
          Math.max(0, hostWidth.value - scrollbarSize),
          ESTIMATED_MIN_WIDTH_PX,
          lockedFields
        )
      : widths
    // User drag wins over estimate maxWidth / fit-scale — apply last and unclamped.
    fields.forEach((field) => {
      const userPx = userWidths.value[field]
      if (userPx != null) {
        fitted[field] = userPx
      }
    })
    return fitted
  }

  const columnWidthRules = ref<ReturnType<typeof computeColumnWidthRules>>({})

  watch(
    () =>
      [
        displayData.value.length,
        layoutFields.value.join('\0'),
        props.size,
        props.leftoverStrategy,
        flexFields.value.join('\0'),
        userWidths.value,
        props.fitContainer,
        hostWidth.value,
      ] as const,
    ([rowCount, ...widthSettings], previous) => {
      // Keep the current widths on a pure append. Layout and manual width changes still apply.
      if (
        displayDataAppended.value &&
        previous &&
        rowCount > previous[0] &&
        widthSettings.every((value, index) => value === previous[index + 1]) &&
        Object.keys(columnWidthRules.value).length > 0
      ) {
        return
      }
      const lockedFields = Object.keys(userWidths.value)
      const next = computeColumnWidthRules(
        layoutFields.value,
        estimateColumnWidths(),
        props.leftoverStrategy,
        flexFields.value,
        lockedFields
      )
      if (!areWidthRulesEqual(columnWidthRules.value, next)) {
        columnWidthRules.value = next
      }
    },
    { immediate: true }
  )

  return { userWidths, columnWidthRules }
}
