import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import useLoadMore from './use-load-more'

it('only prefetches for fresh downward intent, with a manual retry after failure', () => {
  const request = vi.fn()
  let hasMore = true
  let failed = false
  let loadingMore = false
  const grid = useLoadMore({
    rootEl: ref(null),
    rowHeight: () => 28,
    hasMore: () => hasMore,
    loadingMore: () => loadingMore,
    failed: () => failed,
    wrapLine: () => false,
    data: () => [],
    request,
    onScrollActivity: () => undefined,
  })
  const scroll = (scrollTop: number) => grid.onScroll({ isY: true, scrollTop, scrollHeight: 1000, bodyHeight: 200 })
  const wheelDown = () => grid.onWheel({ deltaY: 10, deltaX: 0 } as WheelEvent)
  scroll(720)
  wheelDown()
  scroll(710)
  expect(request).not.toHaveBeenCalled()
  scroll(730)
  loadingMore = true
  wheelDown()
  scroll(770)
  expect(request).toHaveBeenCalledTimes(1)

  loadingMore = false
  failed = true
  wheelDown()
  scroll(800)
  expect(request).toHaveBeenCalledTimes(1)
  expect(grid.showLoadMoreBar.value).toBe(true)
  grid.requestLoadMore()
  expect(request).toHaveBeenCalledTimes(2)

  hasMore = false
  grid.requestLoadMore()
  expect(request).toHaveBeenCalledTimes(2)
})
