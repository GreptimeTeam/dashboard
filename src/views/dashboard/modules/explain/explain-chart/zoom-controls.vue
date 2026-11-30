<template lang="pug">
.zoom-controls
  a-button(type="text" size="small" @click="handleZoomIn")
    template(#icon)
      IconZoomIn
  a-button(type="text" size="small" @click="handleResetZoom")
    template(#icon)
      IconRefresh
  a-button(type="text" size="small" @click="handleZoomOut")
    template(#icon)
      IconZoomOut
</template>

<script lang="ts" setup name="ZoomControls">
  import * as d3 from 'd3'
  import { onMounted, onBeforeUnmount, nextTick } from 'vue'
  import { IconZoomIn, IconZoomOut, IconRefresh } from '@arco-design/web-vue/es/icon'

  const props = defineProps<{
    treeContainer: HTMLDivElement | null
  }>()

  // Zoom configuration
  const minScale = 0.1
  const maxScale = 3
  const lastTransform = ref<d3.ZoomTransform | null>(null)

  // Create the zoom behavior (not computed, created once)
  const zoomListener = d3
    .zoom<SVGSVGElement, unknown>()
    .scaleExtent([minScale, maxScale])
    .on('zoom', (event) => {
      if (!props.treeContainer) return
      const g = d3.select(props.treeContainer).select('svg > g.zoom-root')
      g.attr('transform', event.transform.toString())
      lastTransform.value = event.transform
    })

  // Get SVG element from tree container
  function getSvg() {
    if (!props.treeContainer) return null
    return d3.select(props.treeContainer).select<SVGSVGElement>('svg')
  }

  // Apply zoom behavior to SVG (called when SVG is created via event)
  function applyZoom(
    svg: d3.Selection<SVGSVGElement, unknown, null, undefined>,
    preservedTransform: d3.ZoomTransform | null = null
  ) {
    if (!props.treeContainer) return

    // Set explicit dimensions first
    svg
      .attr('width', props.treeContainer.clientWidth || 800)
      .attr('height', props.treeContainer.clientHeight || 600)
      .attr('viewBox', null)

    // Apply zoom behavior
    svg.call(zoomListener)

    // Restore preserved transform or set an initial transform
    if (preservedTransform) {
      svg.call(zoomListener.transform, preservedTransform)
      lastTransform.value = preservedTransform
    } else {
      // Initial Y offset matches tree container's Y offset (20px)
      // Default scale is 1.0 (no scaling) - fonts will appear at their set size
      const initial = d3.zoomIdentity.translate(0, 0).scale(1.0)
      svg.call(zoomListener.transform, initial)
      lastTransform.value = initial
    }
  }

  // Zoom control functions
  function handleZoomIn() {
    const svg = getSvg()
    if (!svg) return
    ;(svg.transition().duration(300) as any).call(zoomListener.scaleBy, 1.3) // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  function handleZoomOut() {
    const svg = getSvg()
    if (!svg) return
    ;(svg.transition().duration(300) as any).call(zoomListener.scaleBy, 1 / 1.3) // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  // Fit the drawing's width (never zooming in past 1), centred when it is narrower than the view, top aligned.
  // The height is not fitted: a long plan would shrink to unreadable cards, so it is panned instead.
  function fitTransform(): d3.ZoomTransform {
    const container = props.treeContainer
    const zoomRoot = container ? (d3.select(container).select('svg > g.zoom-root').node() as SVGGElement | null) : null
    const box = zoomRoot?.getBBox()
    if (!container || !box || !box.width) return d3.zoomIdentity
    const width = container.clientWidth || 800
    const k = Math.max(minScale, Math.min(1, (width - 40) / box.width))
    const left = Math.max(20, (width - box.width * k) / 2)
    return d3.zoomIdentity.translate(left - box.x * k, 20 - box.y * k).scale(k)
  }

  function handleResetZoom() {
    const svg = getSvg()
    if (!svg) return
    const transform = fitTransform()
    ;(svg as any).call(zoomListener.transform, transform) // eslint-disable-line @typescript-eslint/no-explicit-any
    lastTransform.value = transform
  }

  // Handle window resize - reset zoom to fit new dimensions
  function handleResize() {
    nextTick(() => {
      handleResetZoom()
    })
  }

  // Set up resize listener on mount
  onMounted(() => {
    window.addEventListener('resize', handleResize)
  })

  // Clean up resize listener on unmount
  onBeforeUnmount(() => {
    window.removeEventListener('resize', handleResize)
  })

  // Expose methods for tree-view and parent to use
  defineExpose({
    applyZoom,
    getLastTransform: () => lastTransform.value,
    getZoomListener: () => zoomListener,
    handleResetZoom,
  })
</script>
