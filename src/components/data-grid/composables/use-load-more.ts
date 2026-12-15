import { computed, nextTick, ref, type Ref } from 'vue'
import type { TableData } from '../types'

const NEAR_END_PX = 120
const MAX_PREFETCH_PX = 360
const SCROLL_INTENT_MS = 400

export default function useLoadMore(options: {
  rootEl: Ref<HTMLElement | null>
  rowHeight: () => number
  hasMore: () => boolean
  loadingMore: () => boolean
  failed: () => boolean
  wrapLine: () => boolean
  data: () => TableData[]
  /** Emit reachEnd to the parent (parents own the "is there more" decision). */
  request: () => void
  /** Close transient popups when the user scrolls. */
  onScrollActivity: () => void
}) {
  const { rootEl, request, onScrollActivity } = options

  /** True while the viewport sits at the end of the loaded rows. */
  const nearEnd = ref(false)
  /** VXE horizontal scrollbar height — keeps the footer from covering it. */
  const scrollXOffset = ref(0)
  /** Last wheel offset reported by VXE (virtual scrolling keeps it internally). */
  let lastScrollTop = 0
  let lastScrollIntentAt = -Infinity
  let touchY: number | undefined

  function onWheel(event: WheelEvent) {
    lastScrollIntentAt = !event.shiftKey && event.deltaY > Math.abs(event.deltaX) ? Date.now() : -Infinity
  }

  function onTouchStart(event: TouchEvent) {
    touchY = event.touches.length === 1 ? event.touches[0].clientY : undefined
  }

  function onTouchMove(event: TouchEvent) {
    const y = event.touches.length === 1 ? event.touches[0].clientY : undefined
    lastScrollIntentAt = y != null && touchY != null && y < touchY ? Date.now() : -Infinity
    touchY = y
  }

  const showLoadMoreBar = computed(
    () => options.hasMore() && (options.loadingMore() || options.failed() || nearEnd.value)
  )

  function syncScrollXOffset() {
    const el = rootEl.value?.querySelector('.vxe-table--scroll-x-virtual') as HTMLElement | null
    scrollXOffset.value = el ? el.offsetHeight : 0
  }

  /** Total content height in px (fixed row height, or averaged when wrapping). */
  function estimateContentHeight(): number {
    const data = options.data()
    if (!options.wrapLine() || !data.length) {
      return data.length * options.rowHeight()
    }
    const rowEls = rootEl.value?.querySelectorAll('.vxe-body--row')
    if (!rowEls?.length) {
      return data.length * options.rowHeight()
    }
    let total = 0
    rowEls.forEach((el) => {
      total += (el as HTMLElement).offsetHeight
    })
    return (total / rowEls.length) * data.length
  }

  function requestLoadMore() {
    if (!options.hasMore() || options.loadingMore()) {
      return
    }
    lastScrollIntentAt = -Infinity
    request()
  }

  function onScroll(params: { isY?: boolean; scrollTop?: number; scrollHeight?: number; bodyHeight?: number }) {
    onScrollActivity()
    const { isY, scrollTop, scrollHeight, bodyHeight } = params
    if (!isY || scrollTop == null || scrollHeight == null || bodyHeight == null) {
      return
    }
    const remaining = scrollHeight - scrollTop - bodyHeight
    const down = scrollTop > lastScrollTop
    lastScrollTop = scrollTop
    nearEnd.value = remaining <= NEAR_END_PX
    const prefetchDistance = Math.min(bodyHeight / 2, MAX_PREFETCH_PX)
    const deliberate = Date.now() - lastScrollIntentAt <= SCROLL_INTENT_MS
    if (down && deliberate && !options.failed() && remaining <= prefetchDistance) {
      requestLoadMore()
    }
  }

  /**
   * Recompute the end state from real geometry. A page that does not fill the
   * viewport has nothing to scroll, so the footer shows up right away and the user
   * clicks it to continue. Auto-loading stays tied to real scroll events, which
   * keeps repeated appends from feeding themselves.
   */
  function checkViewportFilled() {
    nextTick(() => {
      if (!options.hasMore()) {
        nearEnd.value = false
        return
      }
      const bodyEl = rootEl.value?.querySelector('.vxe-table--body-wrapper') as HTMLElement | null
      if (!bodyEl) {
        return
      }
      syncScrollXOffset()
      // VXE virtual scrolling keeps the wheel offset internally, so the wrapper's
      // scrollHeight stays at the viewport height — estimate the content height.
      const remaining = estimateContentHeight() - lastScrollTop - bodyEl.clientHeight
      nearEnd.value = remaining <= NEAR_END_PX
    })
  }

  return {
    nearEnd,
    scrollXOffset,
    showLoadMoreBar,
    onWheel,
    onTouchStart,
    onTouchMove,
    onScroll,
    requestLoadMore,
    checkViewportFilled,
    syncScrollXOffset,
  }
}
