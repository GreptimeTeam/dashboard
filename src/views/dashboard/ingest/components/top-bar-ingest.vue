<template lang="pug">
.top-bar.gpt-content-toolbar
  .top-bar-fields
    slot(name="selector")
    a-button(
      v-if="hasButtons"
      type="primary"
      size="medium"
      :loading="loading"
      :disabled="disabled"
      @click="emitSubmit"
    ) {{ submitLabel }}
  slot(name="extra")
</template>

<script lang="ts" setup name="TopBarIngest">
  const props = defineProps({
    disabled: {
      type: Boolean,
      default: false,
    },
    loading: {
      type: Boolean,
      default: false,
    },
    hasButtons: {
      type: Boolean,
      default: true,
    },
    submitLabel: {
      type: String,
      default: 'Submit',
    },
  })

  const emits = defineEmits(['submit'])

  const emitSubmit = () => {
    emits('submit')
  }
</script>

<style lang="less" scoped>
  .top-bar-fields {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    flex: 1;
    min-width: 0;
    gap: var(--gpt-gap-md) var(--gpt-gap-lg);
  }

  .top-bar {
    .top-bar-fields > :deep(.arco-select) {
      width: 140px;
    }
  }
</style>
