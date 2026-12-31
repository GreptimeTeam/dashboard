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
      background-color: var(--gpt-bg-panel);
      border: 1px solid var(--gpt-border-default);
      border-radius: var(--gpt-radius-md);
      padding: 4px;
      box-shadow: var(--gpt-shadow-sm);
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
    font-size: var(--gpt-font-base);
    color: var(--gpt-text-primary);
    white-space: nowrap;

    .slot-param {
      min-width: 0;
      max-width: 420px;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--gpt-text-secondary);
      font-family: var(--font-mono);
      font-size: var(--gpt-font-sm);
    }

    .slot-shape {
      color: var(--warning-color);
    }
  }

  .plan-card {
    width: auto;
    min-width: 260px;
    max-width: 400px;
    background-color: var(--gpt-bg-panel);
    border: 1px solid var(--gpt-border-strong);
    border-radius: var(--gpt-radius-sm);
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    overflow: hidden;

    .plan-header {
      display: flex;
      align-items: baseline;
      gap: 8px;
      min-width: 0;
      margin-bottom: 8px;
    }

    .plan-name {
      font-weight: 600;
      color: var(--gpt-text-primary);
      font-size: var(--gpt-font-base);
    }

    .plan-ordinal {
      color: var(--gpt-text-muted);
      font-size: var(--gpt-font-base);
    }

    .plan-coverage {
      margin-left: auto;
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
      font-size: var(--gpt-font-base);
      font-weight: 600;
      color: var(--gpt-text-primary);

      &.not-run {
        font-family: inherit;
        font-weight: 400;
        color: var(--gpt-text-muted);
      }
    }

    .key-median {
      font-family: var(--font-mono);
      font-size: var(--gpt-font-sm);
      color: var(--gpt-text-muted);
    }

    .hot-node {
      margin-left: auto;
      padding: 0 4px;
      border-radius: var(--gpt-radius-xs);
      font-family: var(--font-mono);
      font-size: var(--gpt-font-sm);
      color: var(--gpt-danger);
      border: 1px solid var(--gpt-danger);
    }

    .key-rows {
      margin-top: 4px;
      font-family: var(--font-mono);
      font-size: var(--gpt-font-sm);
      color: var(--gpt-text-muted);
      white-space: nowrap;
    }

    .key-metrics-bar {
      height: 6px;
      margin-top: 6px;
      background-color: var(--gpt-table-head-bg);
      border-radius: var(--gpt-radius-xs);
      overflow: hidden;
    }

    .key-metrics-bar-fill {
      height: 100%;
      border-radius: var(--gpt-radius-xs);
    }

    .node-strip {
      display: flex;
      align-items: flex-end;
      gap: 2px;
      height: 32px;
      margin-top: 6px;
    }

    .strip-seg {
      position: relative;
      flex: 1 1 0;
      min-width: 3px;
      height: 100%;
      display: flex;
      align-items: flex-end;
      background-color: var(--gpt-table-head-bg);
      cursor: default;

      &.missing {
        background: transparent;
        border: 1px dashed var(--gpt-border-default);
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
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px dashed var(--gpt-border-default);
      font-size: var(--gpt-font-base);
      color: var(--gpt-text-secondary);
    }

    .metric-table {
      width: 100%;
      border-collapse: collapse;

      th,
      td {
        padding: 2px 0 2px 12px;
        vertical-align: baseline;
      }

      th:first-child,
      td:first-child {
        padding-left: 0;
      }

      th {
        font-weight: 400;
        text-align: right;
        color: var(--gpt-text-muted);
      }
    }

    .metric-key {
      color: var(--gpt-text-muted);
    }

    .metric-value {
      text-align: right;
      font-family: var(--font-mono);
      color: var(--gpt-text-primary);
      white-space: nowrap;
    }
  }
</style>
