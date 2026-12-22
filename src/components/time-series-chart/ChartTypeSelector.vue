<template>
  <a-select
    v-if="dropdown"
    :model-value="modelValue"
    :trigger-props="{ updateAtScroll: true }"
    @change="emit('update:modelValue', String($event))"
  >
    <a-option v-for="item in options" :key="item.value" :value="item.value" :label="$t(item.label)" />
  </a-select>
  <a-radio-group
    v-else
    class="chart-type-toggle"
    :model-value="modelValue"
    type="button"
    size="small"
    @change="emit('update:modelValue', String($event))"
  >
    <a-radio v-for="item in options" :key="item.value" :value="item.value">
      <span class="chart-type-option">
        <svg class="icon-16"><use :href="item.icon" /></svg>
        <span class="chart-type-label">{{ $t(item.label) }}</span>
      </span>
    </a-radio>
  </a-radio-group>
</template>

<script setup lang="ts">
  import { computed } from 'vue'

  const props = defineProps<{ modelValue: string; dropdown?: boolean; smooth?: boolean; stacked?: boolean }>()
  const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()
  const options = computed(() => [
    { value: 'line', label: 'dashboard.chartLines', icon: '#line' },
    { value: 'bar', label: 'dashboard.chartBars', icon: '#bar' },
    { value: 'scatter', label: 'dashboard.chartPoints', icon: '#point' },
    ...(props.smooth ? [{ value: 'line(smooth)', label: 'dashboard.chartSmooth', icon: '#line' }] : []),
    ...(props.stacked ? [{ value: 'stacked-line', label: 'dashboard.chartStacked', icon: '#stack' }] : []),
  ])
</script>

<style lang="less" scoped>
  .chart-type-option {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    line-height: 1;

    svg {
      flex-shrink: 0;
      color: currentColor;
    }
  }

  .chart-type-label {
    font-size: var(--gpt-font-sm);
    white-space: nowrap;
  }

  .chart-type-toggle.arco-radio-group-button {
    height: var(--gpt-control-height-sm);
    padding: 0;
    overflow: visible;
    background: var(--gpt-bg-panel);
    border: 1px solid var(--gpt-border-strong);
    border-radius: var(--gpt-radius-sm);
    box-shadow: none;

    :deep(.arco-radio-button) {
      position: relative;
      z-index: 0;
      height: 100%;
      margin: 0;
      border: none;
      border-radius: var(--gpt-radius-sm);
      color: var(--gpt-text-secondary);

      &::before {
        display: none;
      }

      &:first-of-type,
      &:last-of-type {
        border-radius: var(--gpt-radius-sm);
      }

      &:not(.arco-radio-checked):not(.arco-radio-disabled):hover {
        z-index: 1;
        color: var(--gpt-text-primary);
        background: var(--grey-bg-color);
      }
    }

    :deep(.arco-radio-button-content) {
      height: 100%;
      display: flex;
      align-items: center;
      padding: 0 10px;
    }

    :deep(.arco-radio-button.arco-radio-checked) {
      z-index: 2;
      color: var(--brand-color);
      background: var(--light-brand-color);
      border: none;

      &::after {
        content: '';
        position: absolute;
        right: 0px;
        bottom: 0px;
        left: 0px;
        height: 2px;
        background: var(--brand-color);
        border-radius: 1px;
      }
    }
  }
</style>
