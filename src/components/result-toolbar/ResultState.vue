<template>
  <div class="result-state" :class="{ 'result-state--overlay': overlay }">
    <a-spin v-if="loading" :loading="true" />
    <span v-else-if="error" class="result-error" role="alert">{{ error }}</span>
    <a-empty v-else :description="description || $t('common.noData')">
      <template #image>
        <img v-if="table" class="result-icon" alt="" :src="tableEmptyIcon" />
        <svg v-else class="result-icon" aria-hidden="true"><use href="#chart-line" /></svg>
      </template>
      <slot />
    </a-empty>
  </div>
</template>

<script setup lang="ts">
  import tableEmptyIcon from '@/assets/images/table-empty.svg?url'

  defineProps<{ table?: boolean; loading?: boolean; overlay?: boolean; description?: string; error?: string | null }>()
</script>

<style scoped>
  .result-state {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 1;
    min-width: 0;
    color: var(--gpt-text-muted);
    font-size: var(--gpt-font-base);
    text-align: center;
  }
  .result-state--overlay {
    position: absolute;
    inset: 0;
    z-index: 2;
    pointer-events: none;
    background: color-mix(in srgb, var(--gpt-bg-panel) 55%, transparent);
  }
  .result-error {
    color: var(--gpt-danger);
    overflow-wrap: anywhere;
  }
  .result-icon {
    width: 44px;
    height: 44px;
  }
  .result-state :deep(.arco-empty-description) {
    font-size: var(--gpt-font-base);
    color: var(--gpt-text-muted);
  }
</style>
