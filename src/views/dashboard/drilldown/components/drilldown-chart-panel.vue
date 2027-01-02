<template lang="pug">
.drilldown-chart-panel(ref="rootRef")
  ResultState.drilldown-chart-panel__state(
    v-if="showLoading || showError || unsupportedMessage || emptyMessage"
    :loading="showLoading"
    :error="showError ? error : null"
    :description="unsupportedMessage || emptyMessage || undefined"
  )
  .drilldown-chart-panel__chart(
    v-else-if="canRender"
    ref="plotRef"
    :title="chartTitle"
    :class="chartClass"
  )
    Chart(
      :key="resolvedRenderKey"
      :height="heightStyle"
      :options="option"
      @time-range-change="onTimeRangeChange"
    )
    ResultState(v-if="loading" loading overlay)
    slot(name="aside")
  .drilldown-chart-panel__footer(v-if="canRender && hasFooter")
    slot(name="footer")
</template>

<script setup lang="ts">
  import ResultState from '@/components/result-toolbar/ResultState.vue'
  import { computed, ref, useSlots } from 'vue'
  import type { EChartsOption } from 'echarts'
  import Chart from '@/components/time-series-chart/index.vue'
  import { useDrilldownContext } from '@/observability/context'
  import useDrilldownChartTime from '@/observability/use-drilldown-chart-time'

  const props = withDefaults(
    defineProps<{
      option: EChartsOption | null
      height: number | string
      loading?: boolean
      error?: string | null
      emptyMessage?: string | null
      unsupportedMessage?: string | null
      renderKey?: string | number
      keepChartWhileLoading?: boolean
      showFooter?: boolean
      chartTitle?: string
      chartClass?: Record<string, boolean>
    }>(),
    {
      loading: false,
      error: null,
      emptyMessage: null,
      unsupportedMessage: null,
      renderKey: undefined,
      keepChartWhileLoading: true,
      showFooter: true,
      chartTitle: undefined,
      chartClass: () => ({}),
    }
  )

  const ctx = useDrilldownContext()
  const slots = useSlots()
  const rootRef = ref<HTMLElement | null>(null)
  const plotRef = ref<HTMLElement | null>(null)
  defineExpose({ plotRef })
  const { onTimeRangeChange } = useDrilldownChartTime(ctx)

  const heightStyle = computed(() => (typeof props.height === 'number' ? `${props.height}px` : props.height))
  const hasOption = computed(() => Boolean(props.option))
  const canRender = computed(() => hasOption.value && (!props.loading || props.keepChartWhileLoading))
  const showLoading = computed(() => props.loading && !canRender.value)
  const showError = computed(() => Boolean(props.error) && !canRender.value)
  const hasFooter = computed(() => props.showFooter && Boolean(slots.footer))
  const resolvedRenderKey = computed(() => String(props.renderKey ?? 'drilldown-chart'))
</script>

<style scoped lang="less">
  .drilldown-chart-panel {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .drilldown-chart-panel__state,
  .drilldown-chart-panel__chart {
    border-radius: var(--gpt-radius-sm);
  }

  .drilldown-chart-panel__state {
    min-height: v-bind(heightStyle);
  }

  .drilldown-chart-panel__chart {
    position: relative;
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--gpt-bg-panel);

    > :deep(.chart-wrap) {
      flex: 1 1 auto;
      min-width: 0;
    }
  }

  .drilldown-chart-panel__footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--gpt-gap-md);
    margin-top: var(--gpt-gap-xs);
  }
</style>
