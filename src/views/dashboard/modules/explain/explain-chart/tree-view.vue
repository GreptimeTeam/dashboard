<template lang="pug">
.tree-view
  .tree-container(ref="treeContainer")
  .strip-tooltip(v-if="tooltip && !pinnedDetail" :style="{ left: `${tooltip.left}px`, top: `${tooltip.top}px` }")
    .strip-tooltip-line(v-for="(line, i) in tooltip.lines" :key="i" :class="{ title: i === 0 }") {{ line }}
    .strip-tooltip-hint {{ t('explain.clickToPin') }}
  .strip-tooltip.pinned(v-if="pinned && pinnedDetail" :style="{ left: `${pinned.left}px`, top: `${pinned.top}px` }")
    .pinned-header
      .strip-tooltip-line.title {{ pinnedDetail.title }}
      a-button(
        size="mini"
        type="text"
        :title="t('common.copy')"
        @click="copyPinned"
      )
        template(#icon)
          icon-copy
      a-button(
        size="mini"
        type="text"
        :title="t('common.close')"
        @click="closePinned"
      )
        template(#icon)
          icon-close
    .pinned-body
      .pinned-context {{ pinnedDetail.context }}
      .strip-tooltip-line(v-if="!pinnedDetail.ran") {{ t('explain.notRunOnNode') }}
      table.pinned-metrics(v-else)
        tr(v-for="[label, value] in pinnedDetail.rows" :key="label")
          td.pinned-label {{ label }}
          td.pinned-value {{ value }}
      .pinned-param(v-if="pinnedDetail.param") {{ pinnedDetail.param }}
</template>

<script lang="ts" setup>
  import * as d3 from 'd3'
  import { flextree } from 'd3-flextree'
  import { render, h, type VNode } from 'vue'
  import { Message } from '@arco-design/web-vue'
  import i18n from '@/locale'
  import PlanCard from './plan-card.vue'
  import {
    CARD_DIMENSIONS,
    FIXED_EXPLAIN_METRICS,
    alignStagePlans,
    formatMetricName,
    formatMetricValue,
    formatNumber,
    formatTimeValue,
    getSlotTree,
    planOrdinalText,
    slotHasShapeDiff,
    summarizeOperator,
    type AlignedOperatorTree,
    type OperatorSummary,
    type StagePlanSlot,
    type StageRow,
  } from '../utils'

  // The chart draws every plan of the stage once (one tree per plan slot), not once per node: a stage 1 "node"
  // is one region's run of the same plan, so the trees would only repeat. What differs between nodes is shown
  // inside each operator card as a strip with one segment per node. The plans of a stage are usually siblings
  // (the inputs of a join), so they are laid out left to right and wrap when the view is too narrow.
  const props = withDefaults(
    defineProps<{
      stageIndex: number
      // Rows of the whole stage. Plan slots and numbering always come from all of them.
      data: StageRow[]
      // Nodes whose values the strips and numbers use; empty means all. Never changes the trees.
      selectedNodes?: number[]
      selectedMetric?: string
      metricsExpanded?: boolean
    }>(),
    { selectedNodes: () => [], selectedMetric: '', metricsExpanded: false }
  )

  const emit = defineEmits<{
    (e: 'svgCreated', payload: { svg: d3.Selection<SVGSVGElement, unknown, null, undefined> }): void
    // Emitted after each paint with a key that only changes when the plans' shape changes.
    (e: 'layoutUpdated', structureKey: string): void
  }>()

  const { t } = i18n.global
  const componentId = computed(() => `tree-view-stage-${props.stageIndex}`)

  const treeContainer = ref<HTMLDivElement | null>(null)
  const measureContainers = new Set<HTMLDivElement>()
  let renderGeneration = 0

  const SLOT_HEADER_GAP = 10
  const SLOT_GAP_X = 48
  const SLOT_GAP_Y = 36
  // Margin the zoom fit keeps on each side of the drawing.
  const VIEW_MARGIN = 20

  const alignment = computed(() => alignStagePlans(props.data ?? []))
  const slotTrees = computed(() =>
    alignment.value.slots.map((slot) => ({ slot, tree: getSlotTree(slot) as AlignedOperatorTree }))
  )

  const visibleNodes = computed(() => {
    const { nodeIds } = alignment.value
    if (!props.selectedNodes.length) return nodeIds
    const selected = new Set(props.selectedNodes)
    return nodeIds.filter((node) => selected.has(node))
  })

  // A stage that ran on one node (stage 0, a single region table) has nothing to compare, so no strip.
  const showStrip = computed(() => alignment.value.nodeIds.length > 1)

  const stageMaxDuration = computed(() => {
    let max = 0
    const walk = (operator: AlignedOperatorTree) => {
      operator.byNode.forEach((plan) => {
        if (typeof plan?.elapsed_compute === 'number') max = Math.max(max, plan.elapsed_compute)
      })
      operator.children.forEach(walk)
    }
    slotTrees.value.forEach(({ tree }) => walk(tree))
    return max
  })

  const structureKey = computed(() =>
    slotTrees.value
      .map(({ slot, tree }) => {
        const keys: string[] = []
        const walk = (operator: AlignedOperatorTree) => {
          keys.push(operator.key)
          operator.children.forEach(walk)
        }
        walk(tree)
        return `${slot.id}:${keys.join(',')}`
      })
      .join('|')
  )

  // Operators of the last paint by key, for the strip tooltip (the cards are static HTML).
  type PaintedOperator = { slot: StagePlanSlot; operator: AlignedOperatorTree; summary: OperatorSummary }
  const paintedOperators = new Map<string, PaintedOperator>()
  // Bumped after each paint, so details read from `paintedOperators` follow live updates.
  const paintVersion = ref(0)

  // Off screen container a paint measures its cards in. Each paint has its own, so a live update that starts
  // a new paint cannot remove the cards an older one is still measuring.
  function createMeasureContainer(): HTMLDivElement {
    const container = document.createElement('div')
    container.style.position = 'absolute'
    container.style.visibility = 'hidden'
    container.style.top = '-9999px'
    container.style.left = '-9999px'
    document.body.appendChild(container)
    measureContainers.add(container)
    return container
  }

  function removeMeasureContainer(container: HTMLDivElement) {
    container.remove()
    measureContainers.delete(container)
  }

  // Render a vnode off screen and keep its size and HTML for a foreignObject.
  function renderInBackground(
    vnode: VNode,
    container: HTMLDivElement
  ): Promise<{ size: [number, number]; html: string }> {
    const holder = document.createElement('div')
    holder.style.width = 'max-content'
    container.appendChild(holder)
    render(vnode, holder)

    return new Promise((resolve) => {
      nextTick(() => {
        const element = holder.firstElementChild as HTMLElement | null
        const width = element?.offsetWidth || CARD_DIMENSIONS.width
        const height = element?.offsetHeight || CARD_DIMENSIONS.minHeight
        const html = holder.innerHTML
        render(null, holder)
        holder.remove()
        resolve({ size: [width, height], html })
      })
    })
  }

  // Header above a plan tree, for what its root card does not show: the root param that tells the plan apart
  // and the shape note. The name, number and coverage are on the root card, as on the table's root row.
  function slotHeaderVNode(slot: StagePlanSlot, tree: AlignedOperatorTree): VNode {
    return h('div', { class: 'slot-header' }, [
      slot.label.param ? h('span', { class: 'slot-param', title: slot.label.param }, slot.label.param) : null,
      slotHasShapeDiff(tree)
        ? h('span', { class: 'slot-shape', title: t('explain.shapeDiffersHint') }, t('explain.shapeDiffers'))
        : null,
    ])
  }

  const slotNeedsHeader = (slot: StagePlanSlot, tree: AlignedOperatorTree) =>
    Boolean(slot.label.param) || slotHasShapeDiff(tree)

  const rootLabel = (slot: StagePlanSlot) => ({
    ordinal: planOrdinalText(slot.label),
    ambiguous: slot.label.ambiguous,
    coverage: slot.byNode.size,
    total: alignment.value.nodeIds.length,
  })

  // Tooltip of a strip segment: the node's exact values. Read from the last paint by `data-op` / `data-node`.
  const tooltip = ref<{ left: number; top: number; lines: string[] } | null>(null)

  function tooltipLines(opKey: string, node: number): string[] | null {
    const painted = paintedOperators.get(opKey)
    const item = painted?.summary.values.find((value) => value.node === node)
    if (!painted || !item) return null
    const lines = [`${t('explain.nodeN', { n: node })} · ${painted.operator.name}`]
    if (!item.ran) {
      lines.push(t('explain.notRunOnNode'))
      return lines
    }
    lines.push(`${formatTimeValue(item.value ?? 0)} · ${formatNumber(item.rows ?? 0)} rows`)
    const metric = props.selectedMetric
    const plan = painted.operator.byNode.get(node)
    if (metric && !FIXED_EXPLAIN_METRICS.includes(metric) && typeof plan?.metrics?.[metric] === 'number') {
      lines.push(`${formatMetricName(metric)}: ${formatMetricValue(metric, plan.metrics[metric])}`)
    }
    return lines
  }

  const segmentAt = (event: MouseEvent) =>
    (event.target as Element | null)?.closest?.('.strip-seg') as HTMLElement | null

  // Position next to the pointer, kept inside the view so a pinned panel near the right edge stays readable.
  function panelPosition(event: MouseEvent): { left: number; top: number } | null {
    const container = treeContainer.value
    if (!container) return null
    const rect = container.getBoundingClientRect()
    return {
      left: Math.max(0, Math.min(event.clientX - rect.left + 12, rect.width - 440)),
      top: Math.max(0, Math.min(event.clientY - rect.top + 12, rect.height - 160)),
    }
  }

  function handlePointerMove(event: MouseEvent) {
    const segment = segmentAt(event)
    const position = panelPosition(event)
    const lines = segment && tooltipLines(segment.dataset.op ?? '', Number(segment.dataset.node))
    tooltip.value = position && lines ? { ...position, lines } : null
  }

  function hideTooltip() {
    tooltip.value = null
  }

  // A clicked segment pins every value of that node (all metrics, full param) in a panel that can be selected
  // and copied, e.g. to note down a slow region. It follows live updates until it is closed.
  const pinned = ref<{ opKey: string; node: number; left: number; top: number } | null>(null)

  const pinnedDetail = computed(() => {
    if (!pinned.value || !paintVersion.value) return null
    const { opKey, node } = pinned.value
    const painted = paintedOperators.get(opKey)
    const item = painted?.summary.values.find((value) => value.node === node)
    if (!painted || !item) return null

    const { slot, operator } = painted
    const ordinal = planOrdinalText(slot.label)
    const plan = item.ran ? operator.byNode.get(node) : null
    const rows: Array<[string, string]> = plan
      ? [
          [formatMetricName('elapsed_compute'), formatTimeValue(item.value ?? 0)],
          [formatMetricName('output_rows'), formatNumber(item.rows ?? 0)],
          ...Object.entries(plan.metrics ?? {})
            .filter(([key, value]) => typeof value === 'number' && !FIXED_EXPLAIN_METRICS.includes(key))
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, value]): [string, string] => [formatMetricName(key), formatMetricValue(key, value)]),
        ]
      : []
    const title = `${t('explain.nodeN', { n: node })} · ${operator.name}`
    const context = [`${t('explain.stage')} ${props.stageIndex}`, `${slot.name}${ordinal ? ` ${ordinal}` : ''}`]
      .concat(slot.label.param ? [slot.label.param] : [])
      .join(' · ')
    const text = [
      title,
      context,
      ...(plan ? rows.map(([label, value]) => `${label}: ${value}`) : [t('explain.notRunOnNode')]),
      ...(item.param ? [`Param: ${item.param}`] : []),
    ].join('\n')
    return { title, context, ran: Boolean(plan), rows, param: item.param, text }
  })

  function handleClick(event: MouseEvent) {
    const segment = segmentAt(event)
    const position = panelPosition(event)
    pinned.value =
      segment && position ? { opKey: segment.dataset.op ?? '', node: Number(segment.dataset.node), ...position } : null
  }

  function closePinned() {
    pinned.value = null
  }

  async function copyPinned() {
    if (!pinnedDetail.value) return
    try {
      await navigator.clipboard.writeText(pinnedDetail.value.text)
      Message.success(t('dashboard.copied'))
    } catch {
      Message.error(t('metrics.copyFailed'))
    }
  }

  const handleKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') closePinned()
  }
  watch(pinned, (value) => {
    if (value) window.addEventListener('keydown', handleKeydown)
    else window.removeEventListener('keydown', handleKeydown)
  })

  // The zoom SVG is created once and kept across live updates (re-creating it flickers and breaks a pan in
  // progress). Layout: svg > g.zoom-root (zoom transform) > g.tree-content (replaced on every paint).
  function ensureViewport() {
    if (!treeContainer.value) return null

    let svg = d3.select(treeContainer.value).select<SVGSVGElement>('svg.explain-svg')
    let zoomRoot = svg.select<SVGGElement>('g.zoom-root')

    if (svg.empty()) {
      svg = d3.select(treeContainer.value).append('svg').attr('class', `explain-svg ${componentId.value}`)
      zoomRoot = svg.append('g').attr('class', `zoom-root ${componentId.value}`)
      svg.on('mousemove.tooltip', handlePointerMove).on('mouseleave.tooltip', hideTooltip).on('click.pin', handleClick)
      emit('svgCreated', { svg })
    }

    svg
      .attr('width', treeContainer.value.clientWidth || 800)
      .attr('height', treeContainer.value.clientHeight || 600)
      .attr('viewBox', null)
    return { svg, zoomRoot }
  }

  type CardEntry = { size: [number, number]; html: string }
  type SlotBlock = {
    group: d3.Selection<SVGGElement, unknown, null, undefined>
    width: number
    height: number
    // Space taken by the slot header above the tree (0 without one).
    headerHeight: number
  }

  // Slot blocks of the last paint, so a width change only moves them instead of repainting the cards.
  let paintedBlocks: SlotBlock[] = []
  let paintedStructureKey = ''
  let packedWidth = 0

  const availableWidth = () => Math.max(0, (treeContainer.value?.clientWidth || 800) - 2 * VIEW_MARGIN)

  // Place the blocks left to right, starting a new row when the next one does not fit at scale 1. The trees of a
  // row start at the same height, so a plan without a header is moved down by its neighbours' header.
  // Returns the number of blocks per row, which is part of the layout key: a new arrangement refits the view.
  function packSlots(blocks: SlotBlock[], width: number): string {
    const rows: SlotBlock[][] = []
    let x = 0
    blocks.forEach((block) => {
      if (!rows.length || (x > 0 && x + block.width > width)) {
        rows.push([])
        x = 0
      }
      rows[rows.length - 1].push(block)
      x += block.width + SLOT_GAP_X
    })

    let y = 0
    rows.forEach((row) => {
      const headerHeight = Math.max(...row.map((block) => block.headerHeight))
      let left = 0
      let rowHeight = 0
      row.forEach((block) => {
        const shift = headerHeight - block.headerHeight
        block.group.attr('transform', `translate(${left}, ${y + shift})`)
        left += block.width + SLOT_GAP_X
        rowHeight = Math.max(rowHeight, shift + block.height)
      })
      y += rowHeight + SLOT_GAP_Y
    })
    return rows.map((row) => row.length).join(',')
  }

  async function redrawTree() {
    if (!treeContainer.value) return
    renderGeneration += 1
    const generation = renderGeneration

    const viewport = ensureViewport()
    if (!viewport) return
    const { zoomRoot } = viewport

    if (!slotTrees.value.length) {
      zoomRoot.selectAll('g.tree-content').remove()
      emit('layoutUpdated', '')
      return
    }

    const nodes = visibleNodes.value
    const stageMax = stageMaxDuration.value
    const cards = new Map<string, CardEntry>()
    const headers = new Map<string, CardEntry>()
    const summaries = new Map<string, PaintedOperator>()
    const pending: Promise<void>[] = []
    const measure = createMeasureContainer()

    slotTrees.value.forEach(({ slot, tree }) => {
      if (slotNeedsHeader(slot, tree)) {
        pending.push(
          renderInBackground(slotHeaderVNode(slot, tree), measure).then((entry) => {
            headers.set(slot.id, entry)
          })
        )
      }
      d3.hierarchy(tree, (operator) => operator.children).each(({ data: operator }) => {
        const summary = summarizeOperator(operator.byNode, { nodes, stageMax })
        summaries.set(operator.key, { slot, operator, summary })
        const vnode = h(PlanCard, {
          operator,
          summary,
          nodes,
          slotNodeCount: slot.byNode.size,
          showStrip: showStrip.value,
          stageMaxDuration: stageMax,
          selectedMetric: props.selectedMetric,
          metricsExpanded: props.metricsExpanded,
          stageIndex: props.stageIndex,
          root: operator.path === '' ? rootLabel(slot) : null,
        })
        pending.push(
          renderInBackground(vnode, measure).then((entry) => {
            cards.set(operator.key, entry)
          })
        )
      })
    })

    // Keep the previous drawing on screen while the cards are measured.
    await Promise.all(pending)
    removeMeasureContainer(measure)
    if (generation !== renderGeneration) return

    const cardSize = (operator: AlignedOperatorTree): [number, number] =>
      cards.get(operator.key)?.size ?? [CARD_DIMENSIONS.width, CARD_DIMENSIONS.minHeight]

    const layout = flextree<AlignedOperatorTree>({
      nodeSize: (node) => {
        const [width, height] = cardSize(node.data)
        return [width + CARD_DIMENSIONS.horizontalPadding, height + CARD_DIMENSIONS.padding]
      },
    })

    zoomRoot.selectAll('g.tree-content').remove()
    const content = zoomRoot
      .append('g')
      .attr('class', 'tree-content')
      .attr('transform', `translate(${VIEW_MARGIN}, ${VIEW_MARGIN})`)

    const blocks: SlotBlock[] = slotTrees.value.map(({ slot, tree }) => {
      const group = content.append('g').attr('class', 'slot-group')

      const root = layout(d3.hierarchy(tree, (operator) => operator.children))
      let minX = Infinity
      let maxX = -Infinity
      let maxY = 0
      root.each((node) => {
        const [width, height] = cardSize(node.data)
        minX = Math.min(minX, node.x - width / 2)
        maxX = Math.max(maxX, node.x + width / 2)
        maxY = Math.max(maxY, node.y + height)
      })
      const treeWidth = maxX - minX

      // A long param must not make the plan's column wider than its tree: it is cut, with the full text in
      // the title.
      let top = 0
      let headerWidth = 0
      const header = headers.get(slot.id)
      if (header) {
        headerWidth = Math.min(header.size[0], Math.max(treeWidth, CARD_DIMENSIONS.width))
        group
          .append('foreignObject')
          .attr('class', 'slot-header-object')
          .attr('width', headerWidth)
          .attr('height', header.size[1] + 4)
          .html(header.html)
        top = header.size[1] + SLOT_HEADER_GAP
      }

      const treeGroup = group.append('g').attr('class', 'slot-tree').attr('transform', `translate(${-minX}, ${top})`)

      treeGroup
        .selectAll('path.link')
        .data(root.links())
        .join('path')
        .attr('class', 'link')
        .attr('fill', 'none')
        .attr('d', ({ source, target }) => {
          const startY = source.y + cardSize(source.data)[1]
          const middleY = (startY + target.y) / 2
          return `M${source.x},${startY}V${middleY}H${target.x}V${target.y}`
        })

      treeGroup
        .selectAll('g.node')
        .data(root.descendants())
        .join('g')
        .attr('class', 'node')
        .attr('transform', (node) => `translate(${node.x - cardSize(node.data)[0] / 2},${node.y})`)
        .append('foreignObject')
        .attr('width', (node) => cardSize(node.data)[0] + 10)
        .attr('height', (node) => cardSize(node.data)[1] + 10)
        .html((node) => cards.get(node.data.key)?.html ?? '')

      return { group, width: Math.max(treeWidth, headerWidth), height: top + maxY, headerHeight: top }
    })

    paintedBlocks = blocks
    paintedStructureKey = structureKey.value
    packedWidth = availableWidth()
    const rows = packSlots(blocks, packedWidth)

    paintedOperators.clear()
    summaries.forEach((value, key) => paintedOperators.set(key, value))
    paintVersion.value += 1
    tooltip.value = null
    emit('layoutUpdated', `${paintedStructureKey}@${rows}`)
  }

  // Panels can be resized without a window resize, so the view's own width is watched.
  function repack() {
    const viewport = ensureViewport()
    const width = availableWidth()
    if (!viewport || !paintedBlocks.length || width === packedWidth) return
    packedWidth = width
    emit('layoutUpdated', `${paintedStructureKey}@${packSlots(paintedBlocks, width)}`)
  }
  const resizeObserver = new ResizeObserver(() => repack())

  onMounted(() => {
    if (treeContainer.value) resizeObserver.observe(treeContainer.value)
  })

  // Redraw on new data (live ticks replace `data`), node filter or card options. The node filter is compared
  // by value because the parent builds a new array on every render.
  watch(
    () => [props.data, props.selectedNodes.join(','), props.selectedMetric, props.metricsExpanded],
    async () => {
      await nextTick()
      await redrawTree()
    },
    { immediate: true }
  )

  onBeforeUnmount(() => {
    renderGeneration += 1
    resizeObserver.disconnect()
    window.removeEventListener('keydown', handleKeydown)
    paintedBlocks = []
    measureContainers.forEach(removeMeasureContainer)
  })

  defineExpose({
    treeContainer,
    redrawTree,
  })
</script>

<style lang="less" scoped>
  .tree-view {
    position: relative;
    width: 100%;
    height: 100%;
  }

  .tree-container {
    width: 100%;
    height: 100%;
    position: relative;
  }

  .strip-tooltip {
    position: absolute;
    z-index: 20;
    max-width: 420px;
    padding: 6px 8px;
    border: 1px solid var(--gpt-border-default);
    border-radius: var(--gpt-radius-md);
    background: var(--gpt-bg-panel);
    box-shadow: var(--gpt-shadow-sm);
    font-family: var(--font-mono);
    font-size: var(--gpt-font-base);
    color: var(--gpt-text-primary);
    pointer-events: none;
    word-break: break-all;

    .strip-tooltip-line.title {
      font-weight: 600;
    }

    .strip-tooltip-hint {
      margin-top: 4px;
      color: var(--gpt-text-muted);
    }

    &.pinned {
      z-index: 21;
      width: 420px;
      max-width: none;
      padding: 4px 4px 8px 8px;
      pointer-events: auto;
      user-select: text;
      cursor: auto;
      word-break: normal;
    }

    .pinned-header {
      display: flex;
      align-items: center;
      gap: 2px;

      .title {
        flex: 1;
        min-width: 0;
      }
    }

    .pinned-body {
      max-height: 320px;
      padding-right: 4px;
      overflow: auto;
    }

    .pinned-context {
      margin-bottom: 4px;
      color: var(--gpt-text-muted);
      word-break: break-all;
    }

    .pinned-metrics {
      width: 100%;
      border-collapse: collapse;

      td {
        padding: 1px 0;
        vertical-align: baseline;
      }

      .pinned-label {
        padding-right: 12px;
        color: var(--gpt-text-muted);
      }

      .pinned-value {
        text-align: right;
        white-space: nowrap;
      }
    }

    .pinned-param {
      margin-top: 6px;
      padding-top: 6px;
      border-top: 1px dashed var(--gpt-border-default);
      color: var(--gpt-text-secondary);
      word-break: break-all;
      white-space: pre-wrap;
    }
  }

  :deep(.link) {
    stroke: var(--gpt-border-strong);
    stroke-width: 1px;
    pointer-events: none;
  }

  :deep(svg),
  :deep(foreignObject) {
    overflow: visible !important;
  }
</style>
