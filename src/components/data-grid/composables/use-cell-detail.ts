import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

const HOVER_OPEN_DELAY_MS = 350
/** Hit area above the cell covering the popover gap (px). */
const TIP_BRIDGE_HEIGHT_PX = 72

export type CellDetailContent = { title: string; content: string }

function asElement(node: EventTarget | Node | null): Element | null {
  if (node instanceof Element) {
    return node
  }
  // Clicks on text inside <pre> yield a Text node — walk up to the element.
  if (node instanceof Node) {
    return node.parentElement
  }
  return null
}

function isInsideTip(node: EventTarget | Node | null): boolean {
  const el = asElement(node)
  if (!el) {
    return false
  }
  return Boolean(el.closest('.dg-cell-detail, .dg-cell-detail-popover, .dg-cell-tip-bridge, .arco-trigger-popup'))
}

function isDetailCell(node: EventTarget | Node | null): HTMLElement | null {
  const el = asElement(node)
  if (!el) {
    return null
  }
  return el.closest('.vxe-body--column.dg-detail-cell')
}

/** True while the user is dragging a text selection inside the tip. */
function selectionInsideTip(): boolean {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return false
  }
  const tip = document.querySelector('.dg-cell-detail')
  if (!tip) {
    return false
  }
  for (let i = 0; i < selection.rangeCount; i += 1) {
    const range = selection.getRangeAt(i)
    if (tip.contains(range.commonAncestorContainer)) {
      return true
    }
  }
  return false
}

/**
 * Overflow tip = Arco popover portaled to body (avoids table overflow:hidden).
 * Cell + invisible bridge + popover form one hover unit — no leave-delay timer.
 * Do not mount the popup inside the cell: VXE overflow/transform would clip it.
 */
export default function useCellDetail(options: {
  rootEl: Ref<HTMLElement | null>
  enabled?: () => boolean
  resolveDetail: (cell: HTMLElement) => CellDetailContent | null
}) {
  const { rootEl, resolveDetail } = options
  const isEnabled = () => options.enabled?.() ?? true

  const cellDetail = ref<CellDetailContent | null>(null)
  const cellDetailVisible = ref(false)
  const cellDetailAnchorStyle = ref<Record<string, string>>({ display: 'none' })
  /** Transparent hit strip in the gap between cell and popover. */
  const tipBridgeStyle = ref<Record<string, string>>({ display: 'none' })

  let openTimer: ReturnType<typeof setTimeout> | null = null
  let pointerCell: HTMLElement | null = null
  let sourceCell: HTMLElement | null = null
  let tipHovered = false

  function cancelOpen() {
    if (openTimer != null) {
      clearTimeout(openTimer)
      openTimer = null
    }
  }

  function clearPointerCell() {
    pointerCell?.classList.remove('dg-detail-cell--overflow')
    pointerCell = null
  }

  function hideBridge() {
    tipBridgeStyle.value = { display: 'none' }
  }

  function closeCellDetail() {
    cancelOpen()
    tipHovered = false
    sourceCell = null
    hideBridge()
    cellDetailVisible.value = false
  }

  function isInsideUnit(node: EventTarget | Node | null): boolean {
    if (isInsideTip(node)) {
      return true
    }
    const cell = isDetailCell(node)
    return Boolean(cell && sourceCell && cell === sourceCell)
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
    // Bridge sits above the cell (popover side), not over cell content.
    const top = Math.max(0, rect.top - TIP_BRIDGE_HEIGHT_PX)
    tipBridgeStyle.value = {
      position: 'fixed',
      display: 'block',
      left: `${rect.left}px`,
      top: `${top}px`,
      width: `${Math.max(rect.width, 1)}px`,
      height: `${rect.top - top}px`,
      zIndex: '2999',
    }
  }

  function isDetailContentOverflowing(cell: HTMLElement) {
    const targets = [
      cell.querySelector('.dg-cell-text'),
      cell.querySelector('.dg-merged-cell'),
      cell.querySelector('.vxe-cell'),
    ]
    return targets.some((target) => {
      if (!(target instanceof HTMLElement)) {
        return false
      }
      return target.scrollWidth - target.clientWidth > 1 || target.scrollHeight - target.clientHeight > 1
    })
  }

  function openForCell(cell: HTMLElement) {
    if (!isEnabled()) {
      return
    }
    const detail = resolveDetail(cell)
    if (!detail?.content || !isDetailContentOverflowing(cell)) {
      return
    }
    sourceCell = cell
    setCellDetailAnchor(cell)
    cellDetail.value = detail
    cellDetailVisible.value = true
  }

  function scheduleOpen(cell: HTMLElement) {
    cancelOpen()
    if (!isEnabled()) {
      return
    }
    openTimer = setTimeout(() => {
      openTimer = null
      if (pointerCell === cell) {
        openForCell(cell)
      }
    }, HOVER_OPEN_DELAY_MS)
  }

  function updateDetailHoverCell(event: Event) {
    const target = event.target as Element | null
    if (isInsideTip(target)) {
      return
    }
    const cell = isDetailCell(target)
    if (cell === pointerCell) {
      return
    }

    cancelOpen()
    clearPointerCell()
    pointerCell = cell

    if (!cell || !isEnabled()) {
      // Left the source cell into gap/bridge/outside — tip stays until unit exit.
      return
    }

    if (cell === sourceCell && cellDetailVisible.value) {
      cell.classList.toggle('dg-detail-cell--overflow', true)
      return
    }

    const overflowing = isDetailContentOverflowing(cell)
    cell.classList.toggle('dg-detail-cell--overflow', overflowing)
    if (overflowing) {
      if (sourceCell && sourceCell !== cell && cellDetailVisible.value) {
        closeCellDetail()
      }
      scheduleOpen(cell)
    }
  }

  function onRootMouseLeave(event: MouseEvent) {
    cancelOpen()
    const to = event.relatedTarget
    if (isInsideUnit(to)) {
      if (isInsideTip(to)) {
        tipHovered = true
      }
      clearPointerCell()
      return
    }
    clearPointerCell()
    // Tip stays open while pointer crosses the bridge; document mouseover closes if needed.
  }

  function onTipEnter() {
    tipHovered = true
  }

  function onTipLeave(event: MouseEvent) {
    tipHovered = false
    // Dragging a selection past the tip edge must not dismiss it.
    if (selectionInsideTip()) {
      return
    }
    if (isInsideUnit(event.relatedTarget)) {
      if (isDetailCell(event.relatedTarget) === sourceCell) {
        pointerCell = sourceCell
      }
      return
    }
    // Left tip into outside (not bridge/cell) — close.
    if (!isInsideTip(event.relatedTarget)) {
      closeCellDetail()
    }
  }

  function onBridgeEnter() {
    tipHovered = true
  }

  function onBridgeLeave(event: MouseEvent) {
    if (selectionInsideTip() || isInsideUnit(event.relatedTarget)) {
      return
    }
    tipHovered = false
    closeCellDetail()
  }

  /** Close only when pointer is over something outside the unit. */
  function onDocumentMouseOver(event: MouseEvent) {
    if (!cellDetailVisible.value) {
      return
    }
    if (tipHovered || selectionInsideTip() || isInsideUnit(event.target)) {
      return
    }
    closeCellDetail()
  }

  function onDetailKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      closeCellDetail()
    }
  }

  function onDetailPointerDown(event: PointerEvent) {
    if (event.button !== 0) {
      return
    }
    // Tip content: keep open (text select / click).
    if (isInsideTip(event.target)) {
      cancelOpen()
      return
    }
    const cell = isDetailCell(event.target)
    // Click on the source cell while tip is open — still inside the unit; keep open.
    if (cell && sourceCell && cell === sourceCell && cellDetailVisible.value) {
      cancelOpen()
      return
    }
    const onAction = Boolean(asElement(event.target)?.closest('button, a, .dg-cell-action'))
    // Quick click on an overflow cell: open now (hover open is delayed).
    if (cell && !onAction && isEnabled() && isDetailContentOverflowing(cell)) {
      cancelOpen()
      pointerCell = cell
      cell.classList.add('dg-detail-cell--overflow')
      openForCell(cell)
      return
    }
    cancelOpen()
    if (!cellDetailVisible.value) {
      return
    }
    if (isInsideUnit(event.target)) {
      return
    }
    closeCellDetail()
  }

  function isDetailCellTarget(event: MouseEvent | undefined) {
    const target = event?.target as Element | null
    return Boolean(target?.closest('button, a, .dg-cell-action'))
  }

  onMounted(() => {
    rootEl.value?.addEventListener('mouseover', updateDetailHoverCell)
    rootEl.value?.addEventListener('mouseleave', onRootMouseLeave)
    window.addEventListener('keydown', onDetailKeydown)
    document.addEventListener('pointerdown', onDetailPointerDown)
    document.addEventListener('mouseover', onDocumentMouseOver, true)
  })

  onBeforeUnmount(() => {
    clearPointerCell()
    rootEl.value?.removeEventListener('mouseover', updateDetailHoverCell)
    rootEl.value?.removeEventListener('mouseleave', onRootMouseLeave)
    window.removeEventListener('keydown', onDetailKeydown)
    document.removeEventListener('pointerdown', onDetailPointerDown)
    document.removeEventListener('mouseover', onDocumentMouseOver, true)
    closeCellDetail()
  })

  return {
    cellDetail,
    cellDetailVisible,
    cellDetailAnchorStyle,
    tipBridgeStyle,
    closeCellDetail,
    clearDetailHoverCell: clearPointerCell,
    isDetailCellTarget,
    onTipEnter,
    onTipLeave,
    onBridgeEnter,
    onBridgeLeave,
  }
}
