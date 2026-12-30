<template lang="pug">
BaseUpload(:config="config")
  template(#selector)
    LogIngestionFields

  template(#modal-selector)
    LogIngestionFields(allow-create)
</template>

<script lang="ts" setup>
  import LogIngestionFields from './log-ingestion-fields.vue'

  const ingestStore = useIngestStore()
  const { pipelineName, tableForPipeline, contentType, pipelineOptions } = storeToRefs(ingestStore)

  onActivated(async () => {
    await ingestStore.fetchPipelines()

    if (pipelineOptions.value.length > 0 && !pipelineName.value) {
      pipelineName.value = pipelineOptions.value[0].value
    }
  })

  const { getLogIngestionUploadConfig } = useIngest()
  const config = getLogIngestionUploadConfig(pipelineName, tableForPipeline, contentType)
</script>
