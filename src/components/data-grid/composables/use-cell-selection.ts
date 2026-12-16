import { ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Message } from '@arco-design/web-vue'
import type { TableData } from '../types'

export default function useCellSelection(options: {
  enabled: () => boolean
  rootEl: Ref<HTMLElement | null>
  displayData: Ref<TableData[]>
  readableCellText: (rowIndex: number, field: string) => string
  fields: () => string[]
  scrollToRow: (row: TableData, field: string) => void
}) {
  const { rootEl, displayData, readableCellText } = options
  const { t } = useI18n()
  /** Focused body cell for ⌘/Ctrl+C and arrow navigation (enableCellCopy). */
  const focusedCell = ref<{ rowIndex: number; field: string } | null>(null)

  function setFocusedCell(row: TableData, field: string | undefined) {
    if (!options.enabled() || !field) {
      return
    }
    const rowIndex = typeof row.__rowIndex === 'number' ? row.__rowIndex : -1
    if (rowIndex < 0) {
      return
    }
    focusedCell.value = { rowIndex, field }
    // Keep keyboard nav / ⌘C on the grid host after cell click.
    rootEl.value?.focus({ preventScroll: true })
  }

  function cellClassName({ row, column }: { row: TableData; column: { field?: string } }) {
    if (!options.enabled() || !focusedCell.value) {
      return ''
    }
    const field = column?.field
    const rowIndex = typeof row.__rowIndex === 'number' ? row.__rowIndex : -1
    if (field && rowIndex === focusedCell.value.rowIndex && field === focusedCell.value.field) {
      return 'dg-cell-focused'
    }
    return ''
  }

  async function copyFocusedCell() {
    const focus = focusedCell.value
    if (!focus) {
      return
    }
    const text = readableCellText(focus.rowIndex, focus.field)
    if (!text) {
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      Message.success(t('metrics.copiedToClipboard'))
    } catch {
      Message.error(t('dashboard.copyFailed'))
    }
  }

  function moveFocusedCell(dRow: number, dCol: number) {
    const focus = focusedCell.value
    if (!focus) {
      return
    }
    const fields = options.fields()
    const colIndex = fields.indexOf(focus.field)
    if (colIndex < 0) {
      return
    }
    const rows = displayData.value
    const rowPos = rows.findIndex((row) => row.__rowIndex === focus.rowIndex)
    if (rowPos < 0) {
      return
    }
    const nextRowPos = Math.min(Math.max(rowPos + dRow, 0), rows.length - 1)
    const nextColIndex = Math.min(Math.max(colIndex + dCol, 0), fields.length - 1)
    const nextRow = rows[nextRowPos]
    const nextField = fields[nextColIndex]
    if (!nextRow || !nextField) {
      return
    }
    focusedCell.value = {
      rowIndex: typeof nextRow.__rowIndex === 'number' ? nextRow.__rowIndex : focus.rowIndex,
      field: nextField,
    }
    // Keep keyboard focus visible: VXE virtual rows/columns may be off-screen.
    options.scrollToRow(nextRow, nextField)
  }

  function onGridKeydown(event: KeyboardEvent) {
    if (!options.enabled()) {
      return
    }
    const target = event.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.toString().trim()) {
        return
      }
      if (!focusedCell.value) {
        return
      }
      event.preventDefault()
      copyFocusedCell()
      return
    }

    if (!focusedCell.value) {
      return
    }
    switch (event.key) {
      case 'ArrowUp':
        event.preventDefault()
        moveFocusedCell(-1, 0)
        break
      case 'ArrowDown':
        event.preventDefault()
        moveFocusedCell(1, 0)
        break
      case 'ArrowLeft':
        event.preventDefault()
        moveFocusedCell(0, -1)
        break
      case 'ArrowRight':
        event.preventDefault()
        moveFocusedCell(0, 1)
        break
      default:
        break
    }
  }

  return { cellClassName, setFocusedCell, onGridKeydown }
}
