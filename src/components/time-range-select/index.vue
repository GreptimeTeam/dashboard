<template lang="pug">
TimeSelect(
  v-model:time-length="timeLength"
  v-model:time-range="timeRange"
  :button-type="buttonType"
  :button-class="buttonClass"
  :flex-direction="flexDirection"
  :empty-str="emptyStrComputed"
  :button-size="buttonSize"
  :relative-time-map="relativeTimeMapWithAny"
  :relative-time-options="relativeTimeOptionsWithAny"
)
</template>

<script setup lang="ts">
  import { computed, watch, defineModel } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { getRelativeTimeMap, getRelativeTimeOptions } from '@/views/dashboard/config'
  import TimeSelect from '@/components/time-select/index.vue'

  const { t } = useI18n()

  // Props - same as TimeSelect but with defaults for "Any time"
  const props = withDefaults(
    defineProps<{
      buttonType?: 'text' | 'outline' | 'primary' | 'secondary' | 'dashed'
      buttonClass?: string
      flexDirection?: string
      emptyStr?: string
      buttonSize?: 'medium' | 'small' | 'mini' | 'large'
      showAnyTime?: boolean // New prop to control "Any time" option
    }>(),
    {
      emptyStr: '',
      buttonSize: 'small',
      showAnyTime: true, // Default to showing "Any time" option
      flexDirection: 'row-reverse',
    }
  )

  // Dual model state using defineModel - these are the actual models that users interact with
  const timeLength = defineModel<number>('timeLength', { default: 0 }) // 0 means "Any time" by default
  const timeRange = defineModel<string[]>('timeRange', { default: () => [] })

  // Computed empty string with i18n
  const emptyStrComputed = computed(() => props.emptyStr || t('time-select.anyTime'))

  const relativeTimeMap = computed(() => getRelativeTimeMap(t))
  const relativeTimeOptions = computed(() => getRelativeTimeOptions(t))

  // Add "Any time" option to relative time options
  const relativeTimeMapWithAny = computed(() => {
    if (!props.showAnyTime) return relativeTimeMap.value
    return {
      '-1': t('time-select.anyTime'),
      ...relativeTimeMap.value,
    }
  })

  const relativeTimeOptionsWithAny = computed(() => {
    if (!props.showAnyTime) return relativeTimeOptions.value
    return [{ value: -1, label: t('time-select.anyTime') }, ...relativeTimeOptions.value]
  })

  watch(
    () => [props.showAnyTime, timeLength.value, timeRange.value.length] as const,
    () => {
      if (!props.showAnyTime && timeLength.value <= 0 && timeRange.value.length === 0) {
        timeLength.value = 30
      }
    },
    { immediate: true }
  )

  // Read-only computed property: timeRangeValues - unified format

  const isRelativeTime = computed(() => timeLength.value > 0 && timeRange.value.length !== 2)
  const isAbsoluteTime = computed(() => timeRange.value.length === 2)

  // Expose everything for external access
  defineExpose({
    // Models (read-write)
    timeLength,
    timeRange,
    // Unified values (read-only)
    isRelativeTime,
    isAbsoluteTime,
  })
</script>
