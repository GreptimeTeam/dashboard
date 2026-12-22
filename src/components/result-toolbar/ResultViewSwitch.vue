<template>
  <div class="view-switch">
    <a-button-group>
      <a-button
        v-for="view in views"
        :key="view"
        size="small"
        type="outline"
        :title="$t('dashboard.' + view)"
        :aria-label="$t('dashboard.' + view)"
        :aria-pressed="modelValue === view"
        :class="{ active: modelValue === view }"
        :disabled="view === 'chart' && chartDisabled"
        @click="emit('update:modelValue', view)"
      >
        <svg class="icon-16"><use :href="view === 'table' ? '#tableview' : '#chart'" /></svg>
      </a-button>
    </a-button-group>
  </div>
</template>

<script setup lang="ts">
  const views = ['table', 'chart'] as const
  type View = (typeof views)[number]
  defineProps<{ modelValue: View; chartDisabled?: boolean }>()
  const emit = defineEmits<{ (e: 'update:modelValue', view: View): void }>()
</script>
