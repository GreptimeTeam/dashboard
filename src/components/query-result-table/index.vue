<template lang="pug">
.query-result-table-container(ref="tableContainer" :id="containerId")
  DataGrid(
    v-bind="$attrs"
    :data="data"
    :columns="columns"
    :displayed-columns="visibleFields"
    :ts-column="tsColumn"
    :wrap-line="wrapLine"
    :pagination="false"
    :has-more="hasMore"
    :loading-more="loadingMore"
    :load-more-failed="loadMoreFailed"
    :active-row-key="detailVisible ? selectedRowKey : null"
    :ts-cell-detail="true"
    :enable-cell-copy="true"
    :column-drag="true"
    :pinned-column-fields="pinnedColumnFields"
    @ts-cell-click="handleTsClick"
    @reach-end="emit('reachEnd')"
    @column-order-change="(fields) => emit('columnOrderChange', fields)"
  )
    template(v-for="(_, name) in $slots" #[name]="slotProps")
      slot(v-bind="slotProps || {}" :name="name")

  LogDetail(
    v-model:visible="detailVisible"
    :popup-container="popupContainerSelector"
    :selected-row-key="selectedRowKey"
    :curr-row="selectedRecord"
    :rows="data"
    :columns="columns"
    @update:selected-row-key="selectedRowKey = $event"
  )
</template>

<script lang="ts" setup>
  import { computed, ref } from 'vue'
  import type { ColumnType, TSColumn } from '@/types/query'
  import LogDetail from '@/views/dashboard/logs/query/LogDetail.vue'
  import DataGrid from '@/components/data-grid/DataGrid.vue'

  defineOptions({
    inheritAttrs: false,
  })

  const props = withDefaults(
    defineProps<{
      resultKey: string | number
      data: Record<string, unknown>[]
      columns: ColumnType[]
      displayedColumns?: string[] | null
      tsColumn?: TSColumn | null
      wrapLine?: boolean
      hasMore?: boolean
      loadingMore?: boolean
      loadMoreFailed?: boolean
    }>(),
    {
      hasMore: false,
      loadingMore: false,
      loadMoreFailed: false,
    }
  )

  const emit = defineEmits<{
    (e: 'reachEnd'): void
    (e: 'columnOrderChange', fields: string[]): void
  }>()

  const visibleFields = computed<string[] | null>((previous) => {
    const fields = props.displayedColumns ?? null
    if (previous && fields?.length === previous.length && fields.every((field, index) => field === previous[index])) {
      return previous
    }
    return fields
  })

  // Wrapped rows can grow before VXE syncs its fixed pane. DataGrid still locks the timestamp's order.
  const pinnedColumnFields = computed(() => (!props.wrapLine && props.tsColumn?.name ? [props.tsColumn.name] : []))

  const detailVisible = ref(false)
  const selectedRowKey = ref<number | null>(null)

  const containerId = computed(() => `query-result-table-${props.resultKey}`)
  const popupContainerSelector = computed(() => `#${containerId.value}`)

  const selectedRecord = computed(() => {
    if (selectedRowKey.value === null) return null
    return props.data[selectedRowKey.value] ?? null
  })

  const handleTsClick = (record: Record<string, unknown>, rowIndex: number) => {
    const key = typeof rowIndex === 'number' ? rowIndex : Number(record.__rowIndex)
    if (!Number.isFinite(key)) return
    selectedRowKey.value = key
    detailVisible.value = true
  }
</script>

<style lang="less" scoped>
  .query-result-table-container {
    height: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;

    :deep(.data-grid) {
      flex: 1;
      min-height: 0;
    }
  }
</style>

<style lang="less">
  .query-result-table-container .arco-drawer {
    border: 1px solid var(--gpt-border-default) !important;
  }
</style>
