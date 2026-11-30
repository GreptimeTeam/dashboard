<template lang="pug">
.plan-card(:id="cardId")
  .plan-header
    span.plan-name {{ operatorName }}
    template(v-if="root")
      span.plan-ordinal(v-if="root.ordinal" :title="root.ambiguous ? t('explain.planAmbiguous') : ''") {{ root.ordinal }}
      span.plan-coverage(v-if="root.coverage < root.total") {{ root.coverage }}/{{ root.total }} {{ t('explain.nodes') }}
    span.plan-coverage(v-else-if="operator.shapeDiff" :title="coverageTitle") {{ operator.byNode.size }}/{{ slotNodeCount }}
  .key-metrics
    .key-line
      span.key-duration(:class="{ 'not-run': notRun }") {{ notRun ? t('explain.notRunOnNode') : durationText }}
      span.key-median(v-if="medianText") {{ medianText }}
      span.hot-node(v-if="summary.hotNode !== null" :title="hotTitle") N{{ summary.hotNode }}
    .node-strip(v-if="showStrip")
      span.strip-seg(
        v-for="item in summary.values"
        :key="item.node"
        :class="{ missing: item.value === null, hot: item.node === summary.hotNode }"
        :data-op="operator.key"
        :data-node="item.node"
      )
        span.strip-fill(v-if="item.value !== null" :style="segmentStyle(item.value)")
    .key-metrics-bar(v-else-if="!notRun")
      .key-metrics-bar-fill(:style="{ width: `${durationPercent}%`, backgroundColor: barColor }")
    .key-rows(v-if="!notRun" :title="showStrip ? rowsTitle : ''") {{ rowsText }} rows
  .plan-metrics(v-if="metricRows.length")
    table.metric-table
      thead(v-if="multiNode")
        tr
          th
          th {{ t('explain.max') }}
          th {{ t('explain.median') }}
      tbody
        tr(v-for="row in metricRows" :key="row.key")
          td.metric-key {{ row.label }}
          td.metric-value {{ row.max }}
          td.metric-value(v-if="multiNode") {{ row.median }}
</template>

<script lang="ts" setup name="PlanCard">
  import { computed } from 'vue'
  import i18n from '@/locale'
  import {
    formatMetricName,
    formatTimeValue,
    formatNumber,
    formatMetricValue,
    FIXED_EXPLAIN_METRICS,
    keyBarColor,
    summarizeOperator,
    type AlignedOperator,
    type OperatorSummary,
  } from '../utils'

  // Rendered outside the app (see tree-view), so it uses i18n.global and has no live event handlers:
  // the strip's hover is handled by the tree view through the `data-op` / `data-node` attributes.
  const props = defineProps<{
    operator: AlignedOperator
    // Duration of this operator on the shown nodes (see summarizeOperator).
    summary: OperatorSummary
    // Shown nodes, ascending; the extra metrics are summarised over the same nodes.
    nodes: number[]
    // Nodes that ran this operator's plan.
    slotNodeCount: number
    // The stage ran on more than one node, so the card shows the node strip.
    showStrip: boolean
    // Largest Duration in the whole stage: the bar and strip colours are relative to it, as in the table.
    stageMaxDuration: number
    selectedMetric: string
    metricsExpanded: boolean
    stageIndex: number
    // Set on a plan's root card: what tells the plan apart, as on the table's root row.
    root?: { ordinal: string; ambiguous: boolean; coverage: number; total: number } | null
  }>()

  const { t } = i18n.global

  const cardId = computed(
    () => `plan-card-stage-${props.stageIndex}-${props.operator.key.replace(/[^A-Za-z0-9_-]/g, '_')}`
  )

  const operatorName = computed(() => props.operator.name || t('explain.unknownOperation'))

  const coverageTitle = computed(() =>
    t('explain.operatorCoverage', { n: props.operator.byNode.size, total: props.slotNodeCount })
  )
  const hotTitle = computed(() => t('explain.hotNode'))
  const rowsTitle = computed(() => t('explain.rowsTotal'))

  const reported = computed(() => props.summary.values.filter((item) => item.value !== null))

  // None of the shown nodes ran this operator (the plan shape differs between nodes, or the node filter hides
  // the nodes that did): there is nothing to report, and zeros would read as "ran, took no time".
  const notRun = computed(() => !props.summary.values.some((item) => item.ran))

  // One node: its value, as before. Several: the slowest node's value and the median.
  const durationText = computed(() => {
    if (reported.value.length <= 1) return formatTimeValue(reported.value[0]?.value ?? 0)
    return `${t('explain.max')} ${formatTimeValue(props.summary.max)}`
  })
  const medianText = computed(() =>
    reported.value.length > 1 ? `${t('explain.median')} ${formatTimeValue(props.summary.median)}` : ''
  )

  const percentOf = (value: number, max: number): number => (max > 0 ? Math.min(100, (value / max) * 100) : 0)

  const durationPercent = computed(() => percentOf(props.summary.max, props.stageMaxDuration))
  const barColor = computed(() => keyBarColor(durationPercent.value))

  const rowsText = computed(() => formatNumber(props.summary.rowsTotal))

  // Height: relative to this operator's slowest node, so skew shows even on a cheap operator. Opacity: relative
  // to the whole stage, so a cheap operator stays pale. Red marks the slowest node, only when it is not noise.
  const segmentStyle = (value: number) => {
    const height = Math.max(8, percentOf(value, props.summary.max))
    const opacity = 0.35 + 0.65 * (percentOf(value, props.stageMaxDuration) / 100)
    return { height: `${height}%`, opacity }
  }

  // Same rule as a table cell: the selected metric is one extra row, Expand lists every metric that is not
  // Rows / Duration. Several nodes are summarised as max and median columns, as on the Duration line.
  const metricKeys = computed(() => {
    if (props.metricsExpanded) {
      const keys = new Set<string>()
      props.nodes.forEach((node) => {
        Object.entries(props.operator.byNode.get(node)?.metrics ?? {}).forEach(([key, value]) => {
          if (typeof value === 'number' && !FIXED_EXPLAIN_METRICS.includes(key)) keys.add(key)
        })
      })
      return [...keys].sort((a, b) => a.localeCompare(b))
    }
    const key = props.selectedMetric
    return key && !FIXED_EXPLAIN_METRICS.includes(key) ? [key] : []
  })

  const multiNode = computed(() => reported.value.length > 1)

  const metricRows = computed(() =>
    metricKeys.value.flatMap((key) => {
      const metric = summarizeOperator(props.operator.byNode, { nodes: props.nodes, metric: key })
      if (!metric.values.some((item) => item.value !== null)) return []
      return [
        {
          key,
          label: formatMetricName(key),
          max: formatMetricValue(key, metric.max),
          median: formatMetricValue(key, metric.median),
        },
      ]
    })
  )
</script>
