import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

const HOVER_OPEN_DELAY_MS = 350
const HOVER_CLOSE_DELAY_MS = 200

export type CellDetailContent = { title: string; content: string }

/**
 * Overflow tip = Arco popover portaled to body (avoids table overflow:hidden).
 * Do not mount the popup inside the cell: VXE overflow/transform would clip it.
 */
export default function useCellDetail(options: {
  rootEl: Ref<HTMLElement | null>
  enabled?: () => boolean
  resolveDetail: (cell: HTMLElement) => CellDetailContent | null
}) {
  const { rootEl, resolveDetail } = options
  const isEnabled = () => options.enabled?.() ?? true

  const detailPopup = ref<HTMLElement | null>(null)
  const cellDetail = ref<CellDetailContent | null>(null)
  const cellDetailVisible = ref(false)
  const cellDetailAnchorStyle = ref<Record<string, string>>({ display: 'none' })
  let openTimer: ReturnType<typeof setTimeout> | null = null
  let pointerCell: HTMLElement | null = null
  let sourceCell: HTMLElement | null = null
  let closeTimer: ReturnType<typeof setTimeout> | null = null

  function cancelOpen() {
    if (openTimer != null) {
      clearTimeout(openTimer)
      openTimer = null
    }
  }

  function cancelClose() {
    if (closeTimer !== null) {
      clearTimeout(closeTimer)
      closeTimer = null
    }
  }

  function closeCellDetail() {
    cancelOpen()
    cancelClose()
    pointerCell = null
    sourceCell = null
    cellDetailVisible.value = false
  }

  function scheduleClose() {
    if (!cellDetailVisible.value || closeTimer !== null) return
    closeTimer = setTimeout(() => {
      closeTimer = null
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed && detailPopup.value?.contains(selection.anchorNode)) return
      sourceCell = null
      cellDetailVisible.value = false
    }, HOVER_CLOSE_DELAY_MS)
  }

  function setCellDetailAnchor(cell: Element) {
    const rect = cell.getBoundingClientRect()
    cellDetailAnchorStyle.value = {
      position: 'fixed',
      display: 'block',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${Math.max(rect.width, 1)}px`,
      height: `${Math.max(rect.height, 1)}px`,
    }
  }

  function isDetailContentOverflowing(cell: HTMLElement) {
    // Slot cells (e.g. trace_id links, metric series) may ellipsis an inner
    // element rather than `.dg-cell-text`; inspect every clipping node.
    const targets = [cell, ...cell.querySelectorAll<HTMLElement>('*')]
    return targets.some((target) => {
      const style = window.getComputedStyle(target)
      const clipsX = style.overflowX !== 'visible' || style.textOverflow === 'ellipsis'
      const clipsY = style.overflowY !== 'visible'
      const overflowX = clipsX && target.scrollWidth - target.clientWidth > 1
      const overflowY = clipsY && target.scrollHeight - target.clientHeight > 1
      return overflowX || overflowY
    })
  }

  function openForCell(cell: HTMLElement) {
    if (!isEnabled()) {
      return
    }
    if (!isDetailContentOverflowing(cell)) return
    const detail = resolveDetail(cell)
    if (!detail?.content) {
      return
    }
    cancelClose()
    sourceCell = cell
    setCellDetailAnchor(cell)
    cellDetail.value = detail
    cellDetailVisible.value = true
  }

  function getCell(target: EventTarget | null) {
    if (!(target instanceof Element) || !rootEl.value?.contains(target)) return null
    return target.closest<HTMLElement>('.vxe-body--column.dg-detail-cell')
  }

  function updateDetailHoverCell(event: MouseEvent) {
    const cell = getCell(event.target)
    if (cell === pointerCell) return
    cancelOpen()
    pointerCell = cell
    if (cell && cell === sourceCell) {
      cancelClose()
      return
    }
    scheduleClose()
    if (cell && isEnabled()) {
      openTimer = setTimeout(() => {
        openTimer = null
        openForCell(cell)
      }, HOVER_OPEN_DELAY_MS)
    }
  }

  function onRootMouseLeave() {
    cancelOpen()
    pointerCell = null
    scheduleClose()
  }

  function onTipEnter() {
    cancelOpen()
    cancelClose()
  }

  function onDetailKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      closeCellDetail()
    }
  }

  function onDetailPointerDown(event: PointerEvent) {
    const { target } = event
    if (event.button !== 0 || !(target instanceof Element) || detailPopup.value?.contains(target)) return
    const cell = getCell(target)
    if (cell && cell === sourceCell) return
    closeCellDetail()
    if (cell && !target.closest('button, a, .dg-cell-action')) {
      pointerCell = cell
      openForCell(cell)
    }
  }

  onMounted(() => {
    rootEl.value?.addEventListener('mouseover', updateDetailHoverCell)
    rootEl.value?.addEventListener('mouseleave', onRootMouseLeave)
    window.addEventListener('keydown', onDetailKeydown)
    document.addEventListener('pointerdown', onDetailPointerDown)
  })

  onBeforeUnmount(() => {
    rootEl.value?.removeEventListener('mouseover', updateDetailHoverCell)
    rootEl.value?.removeEventListener('mouseleave', onRootMouseLeave)
    window.removeEventListener('keydown', onDetailKeydown)
    document.removeEventListener('pointerdown', onDetailPointerDown)
    closeCellDetail()
  })

  return {
    cellDetail,
    detailPopup,
    cellDetailVisible,
    cellDetailAnchorStyle,
    closeCellDetail,
    openCellDetail: openForCell,
    onTipEnter,
    onTipLeave: scheduleClose,
  }
}
