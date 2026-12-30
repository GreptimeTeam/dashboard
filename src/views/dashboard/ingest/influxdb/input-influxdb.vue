<template lang="pug">
BaseInput(:config="config")
  template(#selector="{ config }")
    a-select(v-model="precision" size="medium" :options="precisionOptions")
  template(#extra)
    InfluxdbHelp(v-if="config.hasDoc")
</template>

<script lang="ts" setup>
  import { useI18n } from 'vue-i18n'
  import InfluxdbHelp from './influxdb-help.vue'

  const { t } = useI18n()
  const { precision } = storeToRefs(useIngestStore())
  const { getInfluxdbInputConfig } = useIngest()

  const precisionOptions = computed(() => [
    { value: 'ns', label: t('ingest.nanoseconds') },
    { value: 'us', label: t('ingest.microseconds') },
    { value: 'ms', label: t('ingest.milliseconds') },
    { value: 's', label: t('ingest.seconds') },
  ])

  const config = getInfluxdbInputConfig(precision)
</script>
