<template>
  <div class="chart-wrap" :style="{ height }">
    <div ref="chartContainer" class="chart" />
    <div
      v-if="timeInteraction && axisPanBox"
      class="chart-xaxis-pan"
      data-raw-chart-axis-pan="1"
      :style="axisPanBox"
      :title="$t('common.dragToPan')"
      @pointerdown="onAxisPointerDown"
    />
  </div>
</template>

<script setup lang="ts">
  import { ref, onMounted, onBeforeUnmount, nextTick, watch } from 'vue'
  import { useResizeObserver } from '@vueuse/core'
  import * as echarts from 'echarts'
  import type { EChartsOption } from 'echarts'
  import { attachTimeInteraction, getGridRect, toUnixTimeRangeSeconds, type ChartTimeRangeMs } from './time-interaction'

  interface Props {
    options: EChartsOption
    height?: string
    /**
     * Grafana-style plot drag zoom + x-axis pan.
     * Emits `timeRangeChange` with unix-second `[start, end]` on commit.
     */
    timeInteraction?: boolean
  }

  const props = withDefaults(defineProps<Props>(), {
    height: '400px',
    timeInteraction: false,
  })

  const emit = defineEmits<{
    (e: 'layout', chart: echarts.ECharts, options: EChartsOption, released?: ChartTimeRangeMs): void
    (e: 'timeRangeChange', value: [number, number]): void
  }>()

  const chartContainer = ref<HTMLDivElement>()
  const axisPanBox = ref<{ left: string; width: string; top: string; height: string } | null>(null)
  let chartInstance: echarts.ECharts | null = null
  let removeWheelListener: (() => void) | null = null
  let detachTimeInteraction: (() => void) | null = null
  let axisPointerDownHandler: ((e: PointerEvent) => void) | null = null
  /** Block Vue→ECharts option sync while the user is dragging (prevents axis snap-back). */
  let interactionLocked = false
  // Hold the released axis until the new query supplies an option. Never replay
  // pending data from the old window over a successful pan.
  let releasedWindow: ChartTimeRangeMs | undefined
  let displayedOptions = props.options
  let pendingOptions: EChartsOption | null = null

  let isUnmounting = false

  const attachWheelPassthrough = () => {
    if (!chartContainer.value) return
    const el = chartContainer.value
    const onWheel = (e: WheelEvent) => {
      e.stopImmediatePropagation()
    }
    el.addEventListener('wheel', onWheel, { capture: true, passive: false })
    removeWheelListener = () => {
      el.removeEventListener('wheel', onWheel, true)
      removeWheelListener = null
    }
  }

  const syncAxisPanOverlay = () => {
    if (!props.timeInteraction || !chartInstance || isUnmounting) {
      axisPanBox.value = null
      return
    }
    const rect = getGridRect(chartInstance)
    if (!rect) {
      axisPanBox.value = null
      return
    }
    const dom = chartInstance.getDom()
    const axisTop = rect.y + rect.height
    const axisHeight = Math.min(24, dom.clientHeight - axisTop)
    axisPanBox.value = {
      left: `${rect.x}px`,
      width: `${rect.width}px`,
      top: `${axisTop}px`,
      height: `${axisHeight}px`,
    }
  }

  // A pan preview pins the grid in pixels. Restore its responsive constraints
  // before measuring, then fit the committed window over the original data.
  const restoreLayout = () => {
    if (!chartInstance || isUnmounting) return
    chartInstance.setOption(displayedOptions, { notMerge: true })
    emit('layout', chartInstance, displayedOptions, releasedWindow)
    syncAxisPanOverlay()
  }

  let resizePending = false
  const resizeChart = () => {
    if (interactionLocked) {
      resizePending = true
      return
    }
    resizePending = false
    if (chartInstance && chartContainer.value && !isUnmounting) {
      try {
        chartInstance.resize()
        if (releasedWindow) restoreLayout()
        else {
          emit('layout', chartInstance, displayedOptions)
          syncAxisPanOverlay()
        }
      } catch (error) {
        console.warn('Failed to resize chart:', error)
      }
    }
  }

  useResizeObserver(chartContainer, resizeChart)

  const renderOptions = (options: EChartsOption) => {
    if (!chartInstance || isUnmounting) return
    releasedWindow = undefined
    displayedOptions = options
    restoreLayout()
  }

  const applyOptions = (options: EChartsOption) => {
    nextTick(() => {
      if (interactionLocked) {
        pendingOptions = props.options
        return
      }
      renderOptions(options)
    })
  }

  const clearTimeInteraction = () => {
    detachTimeInteraction?.()
    detachTimeInteraction = null
    axisPointerDownHandler = null
    interactionLocked = false
    axisPanBox.value = null
  }

  const bindTimeInteraction = () => {
    clearTimeInteraction()
    if (!props.timeInteraction || !chartInstance || isUnmounting) {
      return
    }

    const bound = attachTimeInteraction(chartInstance, {
      isEnabled: () => props.timeInteraction && !isUnmounting,
      commitPan: (range) => {
        releasedWindow = range
        pendingOptions = null
      },
      restoreOptions: () => {
        if (!pendingOptions && !(releasedWindow && resizePending)) restoreLayout()
      },
      onInteractionLock: (locked) => {
        interactionLocked = locked
        if (!locked && resizePending && !isUnmounting) resizeChart()
        if (!locked && pendingOptions) {
          const options = pendingOptions
          pendingOptions = null
          applyOptions(options)
        }
      },
      onTimeRangeMs: (range) => {
        const unix = toUnixTimeRangeSeconds(range)
        if (unix) {
          emit('timeRangeChange', unix)
        }
      },
    })

    detachTimeInteraction = bound.destroy
    axisPointerDownHandler = bound.onAxisPointerDown
    nextTick(() => syncAxisPanOverlay())
  }

  const onAxisPointerDown = (e: PointerEvent) => {
    axisPointerDownHandler?.(e)
  }

  onMounted(() => {
    if (!chartContainer.value) return
    chartInstance = echarts.init(chartContainer.value)
    renderOptions(props.options)
    attachWheelPassthrough()
    nextTick(bindTimeInteraction)
  })

  watch(() => props.options, applyOptions, { deep: true, flush: 'post' })
  watch(() => props.timeInteraction, bindTimeInteraction, { flush: 'post' })

  onBeforeUnmount(() => {
    isUnmounting = true
    clearTimeInteraction()
    if (removeWheelListener) removeWheelListener()
    if (chartInstance) {
      chartInstance.dispose()
      chartInstance = null
    }
  })

  defineExpose({
    getInstance: () => chartInstance,
  })
</script>

<style scoped>
  .chart-wrap {
    position: relative;
    width: 100%;
  }

  .chart {
    width: 100%;
    height: 100%;
  }

  .chart-xaxis-pan {
    position: absolute;
    z-index: 3;
    box-sizing: border-box;
    cursor: grab;
    background: transparent;
    touch-action: none;
    user-select: none;
  }

  .chart-xaxis-pan:active {
    cursor: grabbing;
  }
</style>
