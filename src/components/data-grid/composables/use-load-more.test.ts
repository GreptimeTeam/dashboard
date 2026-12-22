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
    getScrollData: () => undefined,
    hasMore: () => hasMore,
    loadingMore: () => loadingMore,
    failed: () => failed,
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

it('continues at the scroll limit without another VXE scroll event', () => {
  const request = vi.fn()
  const grid = useLoadMore({
    rootEl: ref(null),
    getScrollData: () => undefined,
    hasMore: () => true,
    loadingMore: () => false,
    failed: () => false,
    request,
    onScrollActivity: () => undefined,
  })
  const bottom = () => grid.onScroll({ isY: true, scrollTop: 800, scrollHeight: 1000, bodyHeight: 200 })
  bottom()
  grid.onWheel({ deltaY: -10, deltaX: 0 } as WheelEvent)
  grid.onWheel({ deltaY: 10, deltaX: 20 } as WheelEvent)
  grid.onWheel({ deltaY: 10, deltaX: 0, ctrlKey: true } as WheelEvent)
  expect(request).not.toHaveBeenCalled()
  grid.onWheel({ deltaY: 10, deltaX: 0 } as WheelEvent)
  grid.onWheel({ deltaY: 10, deltaX: 0 } as WheelEvent)
  expect(request).toHaveBeenCalledTimes(1)
  bottom()
  const touch = (clientX: number, clientY: number) => ({ touches: [{ clientX, clientY }] } as unknown as TouchEvent)
  grid.onTouchStart(touch(0, 100))
  grid.onTouchMove(touch(50, 99))
  expect(request).toHaveBeenCalledTimes(1)
  grid.onTouchMove(touch(50, 50))
  expect(request).toHaveBeenCalledTimes(2)
})

it('updates the footer from the rendered scroll range without requesting another page', () => {
  const request = vi.fn()
  const scroll = { scrollTop: 800, scrollHeight: 1000, clientHeight: 200 }
  const grid = useLoadMore({
    rootEl: ref(null),
    getScrollData: () => scroll,
    hasMore: () => true,
    loadingMore: () => false,
    failed: () => false,
    request,
    onScrollActivity: () => undefined,
  })

  grid.checkViewportFilled()
  expect(grid.showLoadMoreBar.value).toBe(true)
  scroll.scrollHeight = 2000
  grid.checkViewportFilled()
  expect(grid.showLoadMoreBar.value).toBe(false)
  expect(request).not.toHaveBeenCalled()
})
