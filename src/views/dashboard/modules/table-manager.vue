<template lang="pug">
a-card.table-manager.gpt-page-sidebar.gpt-sidebar-header-card.gpt-table-sidebar-card(:bordered="false")
  template(#title)
    a-space.table-sidebar-title(fill :size="10")
      span.gpt-sidebar-heading {{ $t('tables.sidebar.title') }}
      a-button.table-sidebar-refresh(
        type="text"
        size="mini"
        :loading="totalTablesLoading || isRefreshing"
        @click="refreshTablesTree()"
      )
        template(#icon)
          svg.icon-11.brand-color
            use(href="#refresh")
  a-spin(style="width: 100%" :loading="tablesLoading")
    .gpt-table-sidebar-header
      .gpt-table-sidebar-header__label {{ $t('dashboard.database') }}
      .gpt-table-sidebar-header__control
        a-select.table-sidebar-db(
          v-model="activeDatabase"
          size="mini"
          :data="databaseList"
          :filterable="true"
          :allow-search="true"
          :placeholder="$t('dashboard.searchDatabase')"
          @change="onDatabaseChange"
        )
          a-option(v-for="db of databaseList" :key="db" :value="db") {{ db }}
      .gpt-table-sidebar-header__meta
        a-tooltip(v-if="tableCountTooltip" :content="tableCountTooltip")
          span {{ tableCountLabel }}
        span(v-else) {{ tableCountLabel }}
      .gpt-table-sidebar-header__control
        a-input.table-sidebar-search(
          v-model="tablesSearchKey"
          size="mini"
          :allow-clear="true"
          :placeholder="$t('dashboard.input')"
        )
          template(#suffix)
            svg.icon-11.icon-color
              use(href="#search")
      .gpt-table-sidebar-header__pager(v-if="showPager")
        span.page-range {{ pageRangeLabel }}
        .header-pager
          a-button.pager-arrow(
            type="text"
            size="mini"
            :disabled="!canPrev || tablesLoading"
            @click="goPrev"
          ) ‹
          a-input.page-input(
            v-model="pageInput"
            size="mini"
            @press-enter="submitPageInput"
            @blur="submitPageInput"
          )
          span.page-total(v-if="!isTableSearchActive") / {{ pageCount }}
          a-button.pager-arrow(
            type="text"
            size="mini"
            :disabled="!canNext || tablesLoading"
            @click="goNext"
          ) ›
    .table-tree-container(v-if="tablesTreeForDatabase[activeDatabase]?.length" ref="treeContainerRef")
      a-tree.table-tree(
        v-model:expanded-keys="expandedKeys"
        size="small"
        action-on-node-click="expand"
        :ref="(el) => setRefMap(el, activeDatabase)"
        :block-node="true"
        :data="expandedTablesTree"
        :load-more="loadMore"
        :animation="false"
        :virtual-list-props="{ threshold: 100, buffer: 20, height: virtualListHeight }"
      )
        template(#icon="node")
          a-tooltip(v-if="node.node.iconType === 'TAG'" content="TAG")
            IconTag.table-tag-icon(:size="14")
          a-tooltip(v-else-if="getNodeIcon(node.node)" :content="getTableIconTooltip(node.node)")
            svg.icon(:class="getTableIconClass(node.node)")
              use(:href="getNodeIcon(node.node)")
        template(#title="nodeData")
          .tree-data(v-if="!nodeData.isLeaf" :data-table="nodeData.title")
            .data-title(:title="nodeData.title")
              | {{ nodeData.title }}
            TableMenu(
              :nodeData="nodeData"
              :database="activeDatabase"
              :expandedTablesTree="expandedTablesTree"
              @details="showDetails(nodeData, $event)"
            )
          .tree-data(v-else-if="nodeData.dataType")
            .data-title.columns
              | {{ nodeData.title }}
            .tree-data
              transition(name="slide-fade")
                .data-type {{ nodeData.dataType }}
              TableMenu(
                isColumn
                :nodeData="nodeData"
                :database="activeDatabase"
                :expandedTablesTree="expandedTablesTree"
              )
        template(#switcher-icon="nodeData")
          svg.icon-11.icon-color(v-if="!nodeData.isLeaf") 
            use(href="#down")
    EmptyStatus.empty(v-if="!tablesTreeForDatabase[activeDatabase]?.length")
  TableDetailsPopover(
    v-if="details && treeContainerRef"
    :key="JSON.stringify([details.database, details.table])"
    :target="details"
    :container="treeContainerRef"
    @close="details = undefined"
  )
</template>

<script lang="ts" setup name="TableManager">
  import { IconTag } from '@arco-design/web-vue/es/icon'
  import { useDebounceFn, useElementSize } from '@vueuse/core'
  import { useI18n } from 'vue-i18n'
  import useSiderTabs from '@/hooks/sider-tabs'
  import type { TableTreeParent } from '@/store/modules/database/types'
  import type { TableIdentity } from '@/types/table-schema'
  import { invalidateDatabaseTableSchemas } from '@/services/table-schema'
  import TableDetailsPopover from './table-details-popover.vue'

  const { t } = useI18n()
  const props = defineProps<{
    databaseList: string[]
  }>()

  const appStore = useAppStore()
  const { database } = storeToRefs(appStore)

  const { tablesSearchKey, tablesTreeRef, refreshTables, loadMoreColumns } = useSiderTabs()
  const dataBaseStore = useDataBaseStore()
  const { searchTables, MAX_TABLES_PER_PAGE } = dataBaseStore
  const { tablesLoading, totalTablesLoading, tablesTreeForDatabase, tablesTotalByDatabase, tablesPageByDatabase } =
    storeToRefs(dataBaseStore)

  // Browsing a schema must not change the default database for editor requests.
  const activeDatabase = ref<string>(database.value || '')
  const loadMore = (node: TableTreeParent) => loadMoreColumns(node, activeDatabase.value)
  const expandedKeys = ref<number[]>([])

  watch(
    () => props.databaseList,
    (newList) => {
      if (newList.length === 0) {
        activeDatabase.value = ''
        return
      }
      if (!activeDatabase.value || !newList.includes(activeDatabase.value)) {
        activeDatabase.value = newList.includes(database.value) ? database.value : newList[0]
      }
      // The sidebar owns its first page now; do not rely on a connection-level
      // preload (checkTables) to populate the tree.
      if (!tablesTreeForDatabase.value[activeDatabase.value]?.length && !tablesLoading.value) {
        refreshTables(activeDatabase.value, 0)
      }
    },
    { immediate: true }
  )

  const expandedTablesTree = computed(() => {
    return tablesTreeForDatabase.value[activeDatabase.value] || []
  })

  const tablesTotalCount = computed(() => {
    const db = activeDatabase.value
    if (!db) return 0
    const total = tablesTotalByDatabase.value[db]
    if (total !== undefined) return total
    return tablesTreeForDatabase.value[db]?.length ?? 0
  })

  const isTableSearchActive = computed(() => tablesSearchKey.value.trim().length > 0)

  const tablesPage = computed(() => tablesPageByDatabase.value[activeDatabase.value])
  const tablesLoadedCount = computed(() => tablesPage.value?.loaded ?? 0)
  const currentOffset = computed(() => tablesPage.value?.offset || 0)
  const currentPage = computed(() => Math.floor(currentOffset.value / MAX_TABLES_PER_PAGE) + 1)
  const pageCount = computed(() => Math.max(1, Math.ceil(tablesTotalCount.value / MAX_TABLES_PER_PAGE)))

  const showPager = computed(() => {
    if (isTableSearchActive.value) {
      return currentOffset.value > 0 || tablesLoadedCount.value >= MAX_TABLES_PER_PAGE
    }
    return tablesTotalCount.value > MAX_TABLES_PER_PAGE
  })
  const canPrev = computed(() => currentOffset.value > 0)
  const canNext = computed(() => {
    if (isTableSearchActive.value) return tablesLoadedCount.value >= MAX_TABLES_PER_PAGE
    return currentOffset.value + tablesLoadedCount.value < tablesTotalCount.value
  })
  const currentBatch = computed(() => Math.floor(currentOffset.value / MAX_TABLES_PER_PAGE) + 1)
  const pageRangeLabel = computed(() => {
    if (!tablesLoadedCount.value) return '0'
    const start = currentOffset.value + 1
    const end = currentOffset.value + tablesLoadedCount.value
    return `${start.toLocaleString()}–${end.toLocaleString()}`
  })
  const pageInput = ref(String(currentPage.value))
  watch([currentPage, isTableSearchActive], () => {
    pageInput.value = String(isTableSearchActive.value ? currentBatch.value : currentPage.value)
  })

  const tableCountLabel = computed(() => {
    if (isTableSearchActive.value) {
      return `${tablesLoadedCount.value}/${tablesTotalCount.value}`
    }
    return t('tables.sidebar.countTotal', { count: tablesTotalCount.value })
  })

  const tableCountTooltip = computed(() => (isTableSearchActive.value ? t('tables.sidebar.countFilteredTooltip') : ''))

  const setRefMap = (el: any, db: string) => {
    if (!tablesTreeRef.value) {
      tablesTreeRef.value = {}
    }
    tablesTreeRef.value[db] = el
  }

  const runSearch = async () => {
    const keyword = tablesSearchKey.value.trim()
    if (!activeDatabase.value) return
    expandedKeys.value = []
    if (!keyword) {
      await refreshTables(activeDatabase.value, 0)
      return
    }
    await searchTables(activeDatabase.value, keyword, 0)
  }

  const isRefreshing = ref(false)

  const refreshTablesTree = async () => {
    if (isRefreshing.value) return
    isRefreshing.value = true
    try {
      const ok = await appStore.refreshDatabaseList()
      if (!ok) return

      const availableDatabases = appStore.databaseList
      if (activeDatabase.value) invalidateDatabaseTableSchemas(activeDatabase.value)
      if (activeDatabase.value && availableDatabases.includes(activeDatabase.value)) {
        if (isTableSearchActive.value) await runSearch()
        else await refreshTables(activeDatabase.value, 0)
      } else if (availableDatabases.length > 0) {
        const targetDb = availableDatabases.includes(database.value) ? database.value : availableDatabases[0]
        activeDatabase.value = targetDb
        await refreshTables(targetDb, 0)
      }
    } finally {
      isRefreshing.value = false
    }
  }

  let skipNextSearch = false
  const onDatabaseChange = async (db: string) => {
    skipNextSearch = tablesSearchKey.value.trim().length > 0
    tablesSearchKey.value = ''
    expandedKeys.value = []
    activeDatabase.value = db
    await refreshTables(db, 0)
  }

  const resetTreeScroll = async () => {
    await nextTick()
    const tree = tablesTreeRef.value?.[activeDatabase.value]
    const scroller = tree?.$el?.querySelector?.('.arco-virtual-list') as HTMLElement | null
    if (scroller) scroller.scrollTop = 0
  }

  /** Paging keeps the active search filter (offset applies to the same LIKE query). */
  const goToOffset = async (offset: number) => {
    if (offset < 0 || tablesLoading.value) return
    expandedKeys.value = []
    const keyword = tablesSearchKey.value.trim()
    if (keyword) await searchTables(activeDatabase.value, keyword, offset)
    else await refreshTables(activeDatabase.value, offset)
    await resetTreeScroll()
  }

  const goPrev = () => goToOffset(Math.max(0, currentOffset.value - MAX_TABLES_PER_PAGE))
  const goNext = () => goToOffset(currentOffset.value + MAX_TABLES_PER_PAGE)

  const goToPage = async (page: number) => {
    if (page < 1 || page > pageCount.value) return
    await goToOffset((page - 1) * MAX_TABLES_PER_PAGE)
  }

  const submitPageInput = () => {
    const parsed = Number(pageInput.value)
    if (!Number.isFinite(parsed)) {
      pageInput.value = String(isTableSearchActive.value ? currentBatch.value : currentPage.value)
      return
    }
    const target = Math.max(1, Math.round(parsed))
    if (isTableSearchActive.value) {
      pageInput.value = String(target)
      if (target !== currentBatch.value) goToOffset((target - 1) * MAX_TABLES_PER_PAGE)
      return
    }
    const clamped = Math.min(target, pageCount.value)
    pageInput.value = String(clamped)
    if (clamped !== currentPage.value) goToPage(clamped)
  }

  const debouncedSearch = useDebounceFn(() => {
    if (skipNextSearch) {
      skipNextSearch = false
      return
    }
    runSearch()
  }, 300)

  watch(tablesSearchKey, () => debouncedSearch())

  // The sidebar height depends on the page layout (header rows, pager, footer),
  // so measure the tree container instead of subtracting hard-coded viewport vars.
  const treeContainerRef = ref<HTMLElement>()
  const { height: treeContainerHeight } = useElementSize(treeContainerRef)
  const virtualListHeight = computed(() => Math.max(1, Math.floor(treeContainerHeight.value)))

  const details = shallowRef<TableIdentity & { anchor: HTMLElement; tableType?: string }>()
  const showDetails = (node: TableTreeParent, anchor: HTMLElement) => {
    details.value = { database: activeDatabase.value, table: node.title, tableType: node.tableType, anchor }
  }
  watch([activeDatabase, tablesSearchKey, currentPage, tablesLoading], () => {
    details.value = undefined
  })
  onDeactivated(() => {
    details.value = undefined
  })

  const ICON_MAP: { [key: string]: string } = {
    FIELD: '#value',
    TIMESTAMP: '#time-index',
  }

  const getNodeIcon = (node: { iconType?: string; isLeaf?: boolean }) => {
    if (node.iconType) return ICON_MAP[node.iconType] || ''
    return node.isLeaf ? '' : '#table'
  }

  const getTableIconClass = (node: { isLogicalTable?: boolean; isPhysicalMetricTable?: boolean }) => {
    if (node.isLogicalTable) return 'table-icon-logical'
    if (node.isPhysicalMetricTable) return 'table-icon-physical-metric'
    return ''
  }

  const getTableIconTooltip = (node: {
    iconType?: string
    isLogicalTable?: boolean
    isPhysicalMetricTable?: boolean
  }) => {
    if (node.iconType) return node.iconType
    if (node.isLogicalTable) return t('tables.sidebar.logicalTableLabel')
    if (node.isPhysicalMetricTable) return t('tables.sidebar.physicalTableLabel')
    return 'TABLE'
  }
</script>

<style scoped lang="less">
  .arco-card.table-manager {
    border-radius: 0;
    padding: 0;
  }

  .slide-fade-enter-active {
    transition: all 0.3s ease-out;
  }

  .slide-fade-leave-active {
    transition: all 0.8s cubic-bezier(1, 0.5, 0.8, 1);
  }

  .slide-fade-enter-from,
  .slide-fade-leave-to {
    transform: translateX(20px);
    opacity: 0;
  }

  .table-tree-container {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
    overflow: hidden;
    /* Keep the breathing room below the last row, but outside the
       virtual list so its height matches the measured content box. */
    padding-bottom: 8px;
  }

  .table-tree {
    flex: 1;
    min-height: 0;
    height: auto;
    /* global .table-tree adds 8px bottom padding; the virtual list would
       overflow the container by exactly that amount. */
    padding: 0 0 0 10px;

    .table-tag-icon {
      color: var(--gpt-semantic-tag);
    }

    :deep(.arco-tree-node-icon .icon:has(use[href='#table'])) {
      color: var(--gpt-accent-ts);
    }

    :deep(.arco-tree-node-icon .icon:has(use[href='#table']).table-icon-logical) {
      color: var(--gpt-main-purple);
    }

    :deep(.arco-tree-node-icon .icon:has(use[href='#table']).table-icon-physical-metric) {
      color: var(--gpt-text-secondary);
    }

    :deep(.arco-tree-node.arco-tree-node-is-leaf.arco-tree-node-is-tail) {
      margin-bottom: 8px;
    }
  }

  .empty {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
  }

  .table-sidebar-title {
    width: 100%;
  }

  .gpt-table-sidebar-header__pager {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 22px;
    padding: 0 6px;

    .page-range {
      font-size: 12px;
      color: var(--small-font-color);
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
  }

  .header-pager {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--main-font-color);

    .pager-arrow {
      width: 18px;
      height: 20px;
      padding: 0;
    }

    .page-input {
      width: 40px;

      :deep(.arco-input) {
        height: 20px;
        padding: 0 4px;
        text-align: center;
        font-variant-numeric: tabular-nums;
      }
    }

    .page-total {
      font-size: 12px;
      white-space: nowrap;
    }
  }

  .table-sidebar-refresh.arco-btn-text.arco-btn-only-icon {
    width: var(--gpt-control-height-sm);
    height: var(--gpt-control-height-sm);
    padding: 0;
    border: none;
    background: transparent;
  }
</style>
