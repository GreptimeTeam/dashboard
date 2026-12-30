<template lang="pug">
.log-ingestion-fields
  .select-item
    span.label {{ $t('ingest.table') }}
    TableSelect(
      v-model="tableForPipeline"
      size="medium"
      :allow-create="allowCreate"
      :database="database"
    )
  .select-item
    span.label Pipeline
    a-select(
      v-model="pipelineName"
      size="medium"
      allow-search
      :options="pipelineOptions"
      :loading="pipelineLoading"
      :trigger-props="{ autoFitPopupMinWidth: true }"
    )
  .select-item
    span.label {{ $t('ingest.format') }}
    a-select(v-model="contentType" size="medium")
      a-option(value="text/plain") {{ $t('ingest.plainText') }}
      a-option(value="application/json") JSON
      a-option(value="application/x-ndjson") NDJSON
</template>

<script lang="ts" setup>
  import TableSelect from '@/components/table-select/index.vue'
  import { useAppStore } from '@/store'

  defineProps<{ allowCreate?: boolean }>()

  const { database } = storeToRefs(useAppStore())
  const { pipelineName, tableForPipeline, contentType, pipelineOptions, pipelineLoading } = storeToRefs(
    useIngestStore()
  )
</script>

<style scoped lang="less">
  .log-ingestion-fields {
    display: flex;
    flex: 1 1 420px;
    flex-wrap: wrap;
    gap: var(--gpt-gap-md) var(--gpt-gap-lg);
    max-width: 600px;
    min-width: 0;
  }

  .select-item {
    display: flex;
    align-items: center;
    gap: var(--gpt-gap-sm);
    flex: 1 1 130px;
    min-width: 0;

    .label {
      white-space: nowrap;
      color: var(--gpt-text-label);
      font-size: var(--gpt-font-base);
    }

    :deep(.arco-select) {
      flex: 1;
      min-width: 0;
    }
  }
</style>
