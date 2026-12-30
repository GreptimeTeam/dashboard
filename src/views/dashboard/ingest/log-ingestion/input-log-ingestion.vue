<template lang="pug">
BaseInput(:config="config")
  template(#selector)
    LogIngestionFields(allow-create)
</template>

<script lang="ts" setup>
  import LogIngestionFields from './log-ingestion-fields.vue'

  const ingestStore = useIngestStore()
  const route = useRoute()
  const { pipelineName, tableForPipeline, contentType, pipelineOptions } = storeToRefs(ingestStore)

  onActivated(async () => {
    if (route.query.pipeline) {
      pipelineName.value = route.query.pipeline as string
    }
    await ingestStore.fetchPipelines()

    if (pipelineOptions.value.length > 0 && !pipelineName.value) {
      pipelineName.value = pipelineOptions.value[0].value
    }
  })

  const { getLogIngestionInputConfig } = useIngest()
  const config = getLogIngestionInputConfig(pipelineName, tableForPipeline, contentType)
</script>
