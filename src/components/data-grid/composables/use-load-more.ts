import { computed, ref, watch, type Ref } from 'vue'

const NEAR_END_PX = 120
const MAX_PREFETCH_PX = 360
const SCROLL_INTENT_MS = 400

export default function useLoadMore(options: {
  rootEl: Ref<HTMLElement | null>
  getScrollData: () => { scrollTop: number; scrollHeight: number; clientHeight: number } | undefined
  hasMore: () => boolean
  loadingMore: () => boolean
  failed: () => boolean
  /** Emit reachEnd to the parent (parents own the "is there more" decision). */
  request: () => void
  /** Close transient popups when the user scrolls. */
  onScrollActivity: () => void
}) {
  const { rootEl, request, onScrollActivity } = options

  /** True while the viewport sits at the end of the loaded rows. */
  const nearEnd = ref(false)
  let atEnd = false
  /** Last wheel offset reported by VXE (virtual scrolling keeps it internally). */
  let lastScrollTop = 0
  let lastScrollIntentAt = -Infinity
  let touch: Touch | undefined

  const showLoadMoreBar = computed(
    () => options.hasMore() && (options.loadingMore() || options.failed() || nearEnd.value)
  )

  // If the scrollbar was dragged straight to the end, opening the footer
  // shortens the viewport. Keep the last row visible through that one resize.
  watch(showLoadMoreBar, (visible, _, onCleanup) => {
    if (!visible || !atEnd) return
    const handle = rootEl.value?.querySelector<HTMLElement>('.vxe-table--scroll-y-handle')
    if (!handle || handle.scrollHeight <= handle.clientHeight) return
    const height = handle.clientHeight
    const top = handle.scrollTop
    const observer = new ResizeObserver(() => {
      if (handle.clientHeight === height) return
      observer.disconnect()
      if (atEnd && handle.scrollTop === top && handle.clientHeight < height) {
        handle.scrollTop = handle.scrollHeight
      }
    })
    observer.observe(handle)
    onCleanup(() => observer.disconnect())
  })

  function requestLoadMore() {
    if (!options.hasMore() || options.loadingMore()) {
      return
    }
    lastScrollIntentAt = -Infinity
    atEnd = false
    request()
  }

  function onIntent(down: boolean, target: EventTarget | null) {
    lastScrollIntentAt = down ? Date.now() : -Infinity
    // At the bottom a wheel or touch gesture no longer generates a scroll event.
    if (!down || !nearEnd.value || options.failed()) return
    if (atEnd || (target && target instanceof Element && target.closest('.dg-load-more'))) requestLoadMore()
  }

  function onWheel(event: WheelEvent) {
    onIntent(!event.shiftKey && !event.ctrlKey && event.deltaY > Math.abs(event.deltaX), event.target)
  }

  function onTouchStart(event: TouchEvent) {
    touch = event.touches.length === 1 ? event.touches[0] : undefined
  }

  function onTouchMove(event: TouchEvent) {
    const next = event.touches.length === 1 ? event.touches[0] : undefined
    const down = !!next && !!touch && touch.clientY - next.clientY > Math.abs(touch.clientX - next.clientX)
    onIntent(down, event.target)
    touch = next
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
    atEnd = remaining <= 1
    const prefetchDistance = Math.min(bodyHeight / 2, MAX_PREFETCH_PX)
    const deliberate = Date.now() - lastScrollIntentAt <= SCROLL_INTENT_MS
    if (down && deliberate && !options.failed() && remaining <= prefetchDistance) {
      requestLoadMore()
    }
  }

  // Use the virtual extent after VXE renders the data, without treating it as scroll intent.
  function checkViewportFilled() {
    const scroll = options.hasMore() ? options.getScrollData() : undefined
    if (!scroll) {
      nearEnd.value = false
      atEnd = false
      return
    }
    lastScrollTop = scroll.scrollTop
    const remaining = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight
    nearEnd.value = remaining <= NEAR_END_PX
    atEnd = remaining <= 1
  }

  watch(options.hasMore, checkViewportFilled, { flush: 'post' })

  return {
    nearEnd,
    showLoadMoreBar,
    onWheel,
    onTouchStart,
    onTouchMove,
    onScroll,
    requestLoadMore,
    checkViewportFilled,
  }
}
