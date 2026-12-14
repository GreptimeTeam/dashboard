<template lang="pug">
.query-result-table-container(ref="tableContainer" :id="containerId")
  DataGrid(
    v-bind="gridAttrs"
    :pagination="useClientPagination"
    :has-more="scrollPaging && hasMore"
    :loading-more="loadingMore"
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
    :rows="fullRows"
    :columns="columns"
    @update:selected-row-key="selectedRowKey = $event"
  )
</template>

<script lang="ts" setup>
  import { computed, ref, useAttrs } from 'vue'
  import type { ColumnType, TSColumn } from '@/types/query'
  import LogDetail from '@/views/dashboard/logs/query/LogDetail.vue'
  import DataGrid from '@/components/data-grid/DataGrid.vue'

  defineOptions({
    inheritAttrs: false,
  })

  const props = withDefaults(
    defineProps<{
      resultKey: string | number
      /** Explicit Table Query server scroll paging (mutually exclusive with client pager). */
      scrollPaging?: boolean
      hasMore?: boolean
      loadingMore?: boolean
    }>(),
    {
      scrollPaging: false,
      hasMore: false,
      loadingMore: false,
    }
  )

  const emit = defineEmits<{
    (e: 'reachEnd'): void
    (e: 'columnOrderChange', fields: string[]): void
  }>()

  const attrs = useAttrs()

  const useClientPagination = computed(() => !props.scrollPaging)

  const tsColumn = computed(() => (attrs.tsColumn || attrs['ts-column'] || null) as TSColumn | null)

  /** Freeze timestamp on the left; also keeps it out of drag reorder. */
  const pinnedColumnFields = computed(() => (tsColumn.value?.name ? [tsColumn.value.name] : []))

  const gridAttrs = computed(() => {
    const next = { ...attrs } as Record<string, unknown>
    // Avoid forwarding paging props twice via v-bind.
    delete next.scrollPaging
    delete next.hasMore
    delete next.loadingMore
    delete next.resultKey
    return next
  })

  const detailVisible = ref(false)
  const selectedRowKey = ref<number | null>(null)

  const containerId = computed(() => `query-result-table-${props.resultKey}`)
  const popupContainerSelector = computed(() => `#${containerId.value}`)

  const columns = computed(() => (attrs.columns as ColumnType[]) ?? [])
  const fullRows = computed(() => (attrs.data as Record<string, unknown>[]) ?? [])

  const selectedRecord = computed(() => {
    if (selectedRowKey.value === null) return null
    return fullRows.value[selectedRowKey.value] ?? null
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
