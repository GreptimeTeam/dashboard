<template lang="pug">
.explain-chart(:id="`explain-chart-stage-${index}`")
  .chart-main
    .chart-scroll-container
      .chart-empty(v-if="!planRows.length")
        a-empty(:description="$t('explain.noPlans')")
      .chart-container.grab-bing(ref="chartContainer")
        TreeView(
          ref="treeView"
          :data="planRows"
          :selected-nodes="selectedNodes"
          :selected-metric="selectedMetric"
          :metrics-expanded="metricsExpanded"
          :stage-index="index"
          @svgCreated="handleSvgCreated"
          @layoutUpdated="handleLayoutUpdated"
        )
      .controls-wrapper
        ZoomControls(ref="zoomControls" :tree-container="treeContainerRef")
</template>

<script lang="ts" setup name="ExplainChart">
  import * as d3 from 'd3'
  import { parseStagePlan, type StageRow } from '../utils'

  const props = withDefaults(
    defineProps<{
      // Rows of the whole stage: the plans are always built from all of them.
      data: any[]
      index: number
      // Nodes the strips and numbers use; empty uses all. The trees do not change.
      selectedNodes?: number[]
      selectedMetric?: string
      metricsExpanded?: boolean
    }>(),
    { selectedNodes: () => [], selectedMetric: '', metricsExpanded: false }
  )

  const chartContainer = ref<HTMLDivElement | null>(null)
  const treeView = ref<{ treeContainer: HTMLDivElement | null } | null>(null)
  const zoomControls = ref<{
    applyZoom: (svg: any, preservedTransform: any) => void
    getLastTransform: () => any
    handleResetZoom: () => void
  } | null>(null)

  const treeContainerRef = computed(() => treeView.value?.treeContainer || null)

  // Rows that are valid plans (footer rows and bad imports are skipped).
  const planRows = computed<StageRow[]>(() => (props.data ?? []).filter((row) => parseStagePlan(row?.[2]) !== null))

  function handleSvgCreated({ svg }: { svg: any }) {
    zoomControls.value?.applyZoom(svg, zoomControls.value.getLastTransform())
  }

  // Live ticks and node filter changes keep the camera. Only a change of the plans' shape (new query, a
  // plan that appears mid stream) or of how the plans wrap into rows fits the drawing again.
  let lastStructureKey: string | null = null
  function handleLayoutUpdated(structureKey: string) {
    if (structureKey === lastStructureKey) return
    lastStructureKey = structureKey
    if (structureKey) zoomControls.value?.handleResetZoom()
  }

  onBeforeUnmount(() => {
    if (chartContainer.value) {
      d3.select(chartContainer.value).selectAll('*').on('*', null)
    }
  })
</script>

<style lang="less">
  .explain-chart {
    display: flex;
    flex-direction: row;
    align-items: stretch;
    box-sizing: border-box;
    height: 100%;
    min-height: 0;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--gpt-border-default);
    border-radius: var(--gpt-radius-md);
    background: var(--gpt-bg-panel);
    box-shadow: var(--gpt-shadow-sm);

    .chart-main {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
      position: relative;
    }

    .controls-wrapper {
      position: absolute;
      bottom: 10px;
      left: 0;
      width: 100%;
      display: flex;
      justify-content: center;
      z-index: 10;
      pointer-events: none;

      > * {
        pointer-events: auto;
      }
    }

    .chart-scroll-container {
      flex: 1;
      position: relative;
      overflow: hidden;
      min-height: 0;
    }

    .chart-empty {
      position: absolute;
      inset: 0;
      z-index: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }

    .chart-container {
      flex: 1;
      position: relative;
      height: 100%;
      cursor: grab;
      display: flex;
      justify-content: center;
      align-items: center;

      &:active {
        cursor: grabbing;
      }

      .explain-svg {
        width: 100%;
        height: 100%;
      }
    }

    .zoom-controls {
      position: absolute;
      bottom: 10px;
      right: 10px;
      background-color: var(--card-bg-color);
      border-radius: var(--gpt-radius-sm);
      padding: 4px;
      box-shadow: 0 2px 5px var(--box-shadow-color);
      z-index: 10;
      display: flex;
      gap: 4px;
      pointer-events: auto;
    }
  }

  // Plan header and cards are rendered off screen and copied into the SVG, so their styles are global.
  .slot-header {
    display: flex;
    align-items: baseline;
    gap: 8px;
    max-width: 640px;
    padding: 2px 0;
    font-size: var(--gpt-font-md);
    color: var(--main-font-color);
    white-space: nowrap;

    .slot-name {
      font-weight: 600;
    }

    .slot-ordinal,
    .slot-coverage {
      color: var(--third-font-color);
    }

    .slot-param {
      min-width: 0;
      max-width: 420px;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--small-font-color);
      font-family: var(--font-mono);
      font-size: var(--gpt-font-sm);
    }

    .slot-shape {
      color: var(--warning-color);
    }
  }

  .plan-card {
    width: auto;
    min-width: 200px;
    max-width: 320px;
    background-color: var(--card-bg-color);
    border: 1px solid var(--border-color);
    border-radius: var(--gpt-radius-sm);
    padding: 8px;
    box-shadow: 0 2px 5px var(--box-shadow-color);
    display: flex;
    flex-direction: column;
    overflow: hidden;

    .plan-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
      margin-bottom: 6px;
    }

    .plan-name {
      font-weight: bold;
      color: var(--main-font-color);
      font-size: var(--gpt-font-md);
    }

    .plan-coverage {
      color: var(--warning-color);
      font-size: var(--gpt-font-sm);
      white-space: nowrap;
    }

    .key-line {
      display: flex;
      align-items: baseline;
      gap: 8px;
      white-space: nowrap;
    }

    .key-duration {
      font-family: var(--font-mono);
      font-size: var(--gpt-font-md);
      font-weight: 600;
      color: var(--main-font-color);
    }

    .key-median {
      font-family: var(--font-mono);
      font-size: var(--gpt-font-sm);
      color: var(--third-font-color);
    }

    .hot-node {
      margin-left: auto;
      padding: 0 4px;
      border-radius: 2px;
      font-family: var(--font-mono);
      font-size: var(--gpt-font-sm);
      color: var(--gpt-danger);
      border: 1px solid var(--gpt-danger);
    }

    .key-rows {
      margin-top: 2px;
      font-family: var(--font-mono);
      font-size: var(--gpt-font-sm);
      color: var(--third-font-color);
      white-space: nowrap;
    }

    .key-metrics-bar {
      height: 3px;
      margin-top: 4px;
      background-color: var(--grey-bg-color);
      border-radius: 2px;
      overflow: hidden;
    }

    .key-metrics-bar-fill {
      height: 100%;
      border-radius: 2px;
    }

    .node-strip {
      display: flex;
      align-items: flex-end;
      gap: 1px;
      height: 18px;
      margin-top: 4px;
    }

    .strip-seg {
      position: relative;
      flex: 1 1 0;
      min-width: 2px;
      height: 100%;
      display: flex;
      align-items: flex-end;
      background-color: var(--grey-bg-color);
      cursor: default;

      &.missing {
        background: transparent;
        border: 1px dashed var(--border-color);
      }
    }

    .strip-fill {
      width: 100%;
      background-color: var(--gpt-brand-700);
    }

    .strip-seg.hot .strip-fill {
      background-color: var(--gpt-danger);
    }

    .plan-metrics {
      margin-top: 6px;
      padding-top: 6px;
      border-top: 1px dashed var(--border-color);
      font-size: var(--gpt-font-sm);
      color: var(--small-font-color);
    }

    .metric-table {
      width: 100%;
      border-collapse: collapse;

      th,
      td {
        padding: 1px 0 1px 10px;
        vertical-align: baseline;
      }

      th:first-child,
      td:first-child {
        padding-left: 0;
      }

      th {
        font-weight: 400;
        text-align: right;
        color: var(--third-font-color);
      }
    }

    .metric-key {
      color: var(--third-font-color);
    }

    .metric-value {
      text-align: right;
      font-family: var(--font-mono);
      color: var(--main-font-color);
      white-space: nowrap;
    }
  }
</style>
