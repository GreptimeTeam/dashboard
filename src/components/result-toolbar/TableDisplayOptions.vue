<template>
  <a-space class="table-display-options" :size="8">
    <slot />
    <a-checkbox type="button" size="small" :model-value="compact" @change="emit('update:compact', Boolean($event))">
      {{ $t('dashboard.compactRows') }}
    </a-checkbox>
    <a-checkbox size="small" :model-value="wrap" @change="emit('update:wrap', Boolean($event))">
      {{ $t('dashboard.wrapLines') }}
    </a-checkbox>
  </a-space>
</template>

<script setup lang="ts">
  defineProps<{ compact: boolean; wrap: boolean }>()
  const emit = defineEmits<{
    (e: 'update:compact', value: boolean): void
    (e: 'update:wrap', value: boolean): void
  }>()
</script>

<style scoped>
  .table-display-options :deep(.arco-checkbox) {
    min-height: var(--gpt-control-height-sm);
  }

  .table-display-options :deep(.arco-checkbox-label) {
    font-size: var(--gpt-font-base);
  }
</style>
