<template>
  <span class="result-count" :title="preview ? t('dashboard.previewLimit', { count: formatted }) : label">{{
    label
  }}</span>
</template>

<script setup lang="ts">
  /* global BigInt */
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'

  const props = defineProps<{
    count: number
    total?: bigint | number | string | null
    pending?: boolean
    partial?: boolean
    preview?: boolean
    series?: boolean
    step?: number | string
  }>()
  const { t, locale } = useI18n()
  const formatter = computed(() => new Intl.NumberFormat(locale.value))
  const formatted = computed(() => formatter.value.format(props.count))
  const label = computed(() => {
    const count = formatted.value
    if (props.preview) return t('dashboard.firstRows', { count }, props.count)
    if (props.series)
      return props.step == null
        ? t('drilldown.queryResults.seriesCount', { count })
        : t('metrics.resultMeta', { count, step: props.step })
    if (props.total != null || props.pending) {
      const total = props.total == null ? '…' : formatter.value.format(BigInt(props.total))
      return `${count} / ${total} ${t('dashboard.matchingRows', Number(props.total ?? 0))}`
    }
    if (props.partial) return t('dashboard.loadedRows', { count }, props.count)
    return `${count} ${t('dashboard.matchingRows', props.count)}`
  })
</script>

<style scoped>
  .result-count {
    font-size: var(--gpt-font-sm);
    font-weight: normal;
    color: var(--gpt-text-label);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .gpt-query-workspace .result-count {
    font-size: var(--gpt-font-base);
  }
</style>
