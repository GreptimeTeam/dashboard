<template lang="pug">
.data-grid(
  ref="rootEl"
  :tabindex="enableCellCopy ? 0 : undefined"
  :class="{ 'data-grid--metadata': showColumnMetadata, 'data-grid--wrap': wrapLine, 'data-grid--paged': paginationEnabled, 'data-grid--auto-height': !fillHeight, 'data-grid--cell-copy': enableCellCopy }"
  :style="cellTypographyStyle"
  @keydown="onGridKeydown"
  @wheel.capture.passive="loadMore.onWheel"
  @touchstart.capture.passive="loadMore.onTouchStart"
  @touchmove.capture.passive="loadMore.onTouchMove"
)
  .dg-grid-host(ref="gridHostEl")
    component(
      :key="wrapLine ? 'wrap' : 'nowrap'"
      ref="gridRef"
      border="default"
      fit
      size="mini"
      :is="VxeGrid"
      :show-overflow="tableShowOverflow"
      :show-header-overflow="tableHeaderOverflow"
      :height="gridHeight"
      :data="displayData"
      :columns="vxeColumns"
      :loading="loading"
      :row-config="rowConfig"
      :cell-config="cellConfig"
      :column-config="columnConfig"
      :column-drag-config="columnDragConfig"
      :virtual-y-config="virtualYConfig"
      :virtual-x-config="virtualXConfig"
      :scrollbar-config="scrollbarConfig"
      :resizable-config="resizableConfig"
      :show-header="showHeader"
      :row-class-name="rowClassName"
      :cell-class-name="cellClassName"
      @scroll="loadMore.onScroll"
      @cell-click="onCellClick"
      @data-rendered="onDataRendered"
      @column-resizable-change="onColumnResizeChange"
      @column-dragend="onColumnDragEnd"
    )
      // vxe-table 4.7+ splits Loading into vxe-pc-ui; without VxeLoading registered,
      // :loading=true warns unless a #loading slot is provided.
      template(#loading)
        .dg-loading
          a-spin
      template(#empty)
        a-empty.dg-empty(description="No data")
          template(#image)
            img.dg-empty-icon(alt="" :src="tableEmptyIcon")
  button.dg-load-more(
    v-if="loadMore.showLoadMoreBar.value"
    type="button"
    :disabled="loadingMore"
    :class="{ 'is-loading': loadingMore }"
    :aria-busy="loadingMore ? 'true' : 'false'"
    @click="loadMore.requestLoadMore"
  )
    a-spin(v-if="loadingMore" :size="14")
    svg.dg-load-more__icon(v-else)
      use(href="#down")
    span.dg-load-more__text
      | {{ loadingMore ? t('drilldown.logs.loadingMore') : t(loadMoreFailed ? 'logsQuery.retryLoadMore' : 'logsQuery.loadMoreHint') }}
  DataGridPager(
    v-if="paginationEnabled && paginationPlacement === 'bottom'"
    :total="pagination.totalRows.value"
    :current="pagination.currentPage.value"
    :page-size="pagination.pageSize.value"
    :page-size-options="paginationOptions.pageSizeOptions"
    :simple="paginationOptions.simple"
    @update:current="onPageChange"
    @update:page-size="onPageSizeChange"
  )
  a-popover(
    v-model:popup-visible="cellDetailVisible"
    trigger="click"
    position="top"
    popup-container="body"
    content-class="dg-cell-detail-popover"
    :click-to-close="false"
    :click-outside-to-close="false"
    :popup-offset="0"
    :show-arrow="true"
  )
    .dg-cell-detail-anchor(aria-hidden="true" :style="cellDetailAnchorStyle")
    template(#content)
      .dg-cell-detail(
        ref="detailPopup"
        @mouseenter="onTipEnter"
        @mouseleave="onTipLeave"
        @mousedown.stop
        @click.stop
        @pointerdown.stop
      )
        .dg-cell-detail__header
          .dg-cell-detail__title {{ cellDetail?.title }}
          a-button.dg-cell-detail__copy(
            type="text"
            size="mini"
            :aria-label="t('common.copy')"
            :title="t('common.copy')"
            @click.stop="copyCellDetail"
          )
            template(#icon)
              svg.icon(aria-hidden="true")
                use(href="#copy-new")
        pre.dg-cell-detail__content {{ cellDetail?.content }}
  a-dropdown#dg-td-context(
    v-model:popup-visible="contextMenu.contextMenuVisible.value"
    trigger="contextMenu"
    :style="contextMenu.contextMenuStyle.value"
    @clickoutside="contextMenu.hideContextMenu"
    @popup-visible-change="contextMenu.onContextMenuVisibleChange"
    @select="contextMenu.handleMenuClick"
  )
    template(#content)
      a-doption(value="copy") Copy Field Value
      a-dsubmenu(v-if="contextMenu.filterOptions.value.length > 0" trigger="hover") Filter
        template(#content)
          a-doption(v-for="op in contextMenu.filterOptions.value" :key="op" :value="`filter_${op}`") {{ op }} value
</template>

<script setup lang="ts">
  import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, useSlots, watch } from 'vue'
  import { Message } from '@arco-design/web-vue'
  import { useI18n } from 'vue-i18n'
  import { useDebounceFn, useElementSize } from '@vueuse/core'
  import { VxeGrid } from 'vxe-table'
  import 'vxe-table/lib/style.css'
  import type { ColumnType, TSColumn } from '@/types/query'
  import { isJsonDataType } from '@/utils/json-display'
  import tableEmptyIcon from '@/assets/images/table-empty.svg?url'
  import useColumnWidths from './composables/use-column-widths'
  import useCellSelection from './composables/use-cell-selection'
  import useDisplayRows from './composables/use-display-rows'
  import useTimeFormat from './composables/use-time-format'
  import useCellDetail from './composables/use-cell-detail'
  import useContextMenu from './composables/use-context-menu'
  import useLoadMore from './composables/use-load-more'
  import usePagination, {
    DEFAULT_PAGE_SIZE,
    DEFAULT_PAGE_SIZE_OPTIONS,
    type PaginationOptions,
  } from './composables/use-pagination'
  import DataGridPager from './DataGridPager.vue'
  import { formatCellText, renderJsonHeader, renderSemanticHeader, withColumnMetadata } from './renderers'
  import { COLUMN_RESIZE_MIN_WIDTH, type LeftoverStrategy } from './utils/column-widths'
  import { getSeparateFields, isTimeColumn } from './utils/table-data'
  import { buildVxeColumns } from './utils/vxe-columns'
  import getCellString from './utils/cell-text'
  import type { TableData } from './types'

  type VxeColumnInfo = { field?: string; renderWidth: number; renderAutoWidth: number }

  type VxeGridInstance = {
    recalculate?: (refull?: boolean) => Promise<void> | void
    recalcRowHeight?: (rowOrId: unknown) => Promise<void> | void
    getTableColumn?: () => {
      visibleColumn: VxeColumnInfo[]
      /** Already reordered at column-dragend time (visibleColumn may still be stale). */
      collectColumn?: VxeColumnInfo[]
    }
    scrollToRow?: (row: TableData, field: string) => void
    scrollTo?: (scrollLeft: number, scrollTop: number) => Promise<void> | void
  }

  const props = withDefaults(
    defineProps<{
      data: TableData[]
      /** Keep columns, displayedColumns and tsColumn references stable on append to preserve VXE scroll. */
      columns: ColumnType[]
      showColumnMetadata?: boolean
      /** `null` = no explicit layout (all columns); `[]` = every column hidden. */
      displayedColumns?: string[] | null
      tsColumn?: TSColumn | null
      /** Row-detail mode: the timestamp cell is a link (parity with tsCellDetail). */
      tsCellDetail?: boolean
      /**
       * When false: keep timestamp accent styling, but disable format/raw toggle
       * (no header tooltip, no pointer cursor, cell click does not flip format).
       * Use for APIs that already return readable timestamps (e.g. slow-query).
       */
      tsToggle?: boolean
      columnMode?: 'separate' | 'merged' | 'merged-with-keys'
      loading?: boolean
      size?: 'small' | 'mini' | 'medium' | 'large'
      showHeader?: boolean
      activeRowKey?: number | null
      linkColumn?: string
      height?: number
      /** When true: wrap cells and use dynamic row height (VXE showOverflow false). */
      wrapLine?: boolean
      /** Builder mode: show per-cell filter/copy menu (separate only). */
      showContextMenu?: boolean
      /** Drilldown chips (`=~`) vs Logs Query SQL builder (`LIKE`). */
      filterMenuKind?: 'sql-builder' | 'drilldown'
      /**
       * More rows can be fetched: enables the load-more footer + auto load.
       * Parents must freeze the Search/Run time window and keyset inside it on
       * `reachEnd` — never rewrite toolbar time from scroll (see log-keyset-window).
       */
      hasMore?: boolean
      /** A load-more request is in flight. */
      loadingMore?: boolean
      loadMoreFailed?: boolean
      /** Disable row virtualization (small previews render every row). */
      virtual?: boolean | 'auto'
      virtualThreshold?: number
      leftoverStrategy?: LeftoverStrategy
      columnResizable?: boolean
      enableCellCopy?: boolean
      /** Client-side pagination. Mutually exclusive with hasMore load-more. */
      pagination?: boolean | PaginationOptions
      page?: number
      pageSize?: number
      /**
       * When false, the grid sizes to its content and the page scrolls
       * (e.g. Flow `gpt-table-page`). Default fills the parent panel height.
       */
      fillHeight?: boolean
      /**
       * Keep the table at 100% host width: scale column estimates down when they
       * would overflow, so page lists (Flow) stay readable without horizontal scroll.
       */
      fitContainer?: boolean
      /** Enable header column drag-reorder (separate mode only). */
      columnDrag?: boolean
      /**
       * Column fields that must stay put (e.g. timestamp / trace_id). They are
       * excluded from drag / `column-order-change`, and frozen left (`fixed`).
       * Use a stable array on append. An inline array can trigger a VXE column rebuild.
       * Timestamp is also drag-pinned when `tsColumn` is set.
       */
      pinnedColumnFields?: string[]
    }>(),
    {
      data: () => [],
      columns: () => [],
      displayedColumns: null,
      tsColumn: null,
      tsCellDetail: false,
      tsToggle: true,
      columnMode: 'separate',
      loading: false,
      size: 'medium',
      showHeader: true,
      activeRowKey: null,
      linkColumn: '',
      height: 0,
      wrapLine: false,
      showContextMenu: false,
      filterMenuKind: 'sql-builder',
      hasMore: false,
      loadingMore: false,
      loadMoreFailed: false,
      virtual: 'auto',
      virtualThreshold: 50,
      leftoverStrategy: 'last-column',
      columnResizable: true,
      enableCellCopy: false,
      pagination: false,
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      fillHeight: true,
      fitContainer: false,
      columnDrag: false,
      pinnedColumnFields: () => [],
    }
  )

  const emit = defineEmits<{
    (e: 'reachEnd'): void
    (e: 'tsCellClick', row: TableData, rowIndex: number): void
    (e: 'columnLinkClick', columnName: string, value: string, row?: TableData): void
    (e: 'filterConditionAdd', payload: { columnName: string; operator: string; value: unknown }): void
    (e: 'update:page', page: number): void
    (e: 'update:pageSize', size: number): void
    (e: 'pageChange', page: number, pageSize: number): void
    /** Fired after a successful header column drag; fields exclude pinned columns. */
    (e: 'columnOrderChange', fields: string[]): void
  }>()

  const { t } = useI18n()
  const slots = useSlots()
  const { tsViewStr, formatTsDisplay, changeTsView, renderTsHeader } = useTimeFormat()

  const rootEl = ref<HTMLElement | null>(null)
  const gridHostEl = ref<HTMLElement | null>(null)
  const gridRef = ref<VxeGridInstance | null>(null)
  // Measure the grid host — not `.data-grid` — so a bottom pager does not
  // inflate `:height` and clip VXE's horizontal scrollbar under overflow:hidden.
  const { height: hostHeight, width: hostWidth } = useElementSize(gridHostEl)

  const paginationEnabled = computed(() => props.pagination !== false)
  const paginationOptions = computed(() => {
    const raw = props.pagination
    if (!raw || raw === true) {
      return {
        pageSize: props.pageSize || DEFAULT_PAGE_SIZE,
        pageSizeOptions: DEFAULT_PAGE_SIZE_OPTIONS,
        placement: 'bottom' as const,
        simple: false,
      }
    }
    return {
      pageSize: raw.pageSize ?? props.pageSize ?? DEFAULT_PAGE_SIZE,
      pageSizeOptions: raw.pageSizeOptions ?? DEFAULT_PAGE_SIZE_OPTIONS,
      placement: raw.placement ?? 'bottom',
      simple: raw.simple ?? false,
    }
  })
  const paginationPlacement = computed(() => paginationOptions.value.placement)

  const pagination = usePagination({
    enabled: () => paginationEnabled.value,
    data: () => props.data,
    pageSize: () => paginationOptions.value.pageSize,
    activeRowKey: () => props.activeRowKey,
  })

  watch(
    () => props.page,
    (page) => {
      if (paginationEnabled.value && page > 0 && page !== pagination.currentPage.value) {
        pagination.setPage(page)
      }
    },
    { immediate: true }
  )

  function resolveGridApi(): VxeGridInstance | null {
    const raw = gridRef.value as (VxeGridInstance & { getGrid?: () => VxeGridInstance }) | null
    if (!raw) {
      return null
    }
    if (typeof raw.recalculate === 'function') {
      return raw
    }
    if (typeof raw.getGrid === 'function') {
      return raw.getGrid() || null
    }
    return raw
  }

  function onPageChange(page: number) {
    pagination.setPage(page)
    emit('update:page', page)
    emit('pageChange', page, pagination.pageSize.value)
    nextTick(() => resolveGridApi()?.scrollTo?.(0, 0))
  }

  function onPageSizeChange(size: number) {
    pagination.setPageSize(size)
    emit('update:pageSize', size)
    emit('update:page', 1)
    emit('pageChange', 1, size)
    nextTick(() => resolveGridApi()?.scrollTo?.(0, 0))
  }

  const tableHeight = computed(() => {
    if (props.height > 0) {
      return props.height
    }
    return Math.max(0, hostHeight.value)
  })

  /** Prefer measured px; fall back to 100% so first paint is not blank. */
  const gridHeight = computed(() => {
    if (!props.fillHeight) {
      return undefined
    }
    return tableHeight.value > 0 ? tableHeight.value : '100%'
  })

  /** false = allow wrap + dynamic row height; 'ellipsis' = truncate without a native title. */
  const tableShowOverflow = computed(() => (props.wrapLine ? false : 'ellipsis'))
  /** Headers always ellipsis — wrapLine only applies to the body. */
  const tableHeaderOverflow = 'ellipsis'

  const rowHeight = computed(() => {
    switch (props.size) {
      case 'mini':
        return 28
      case 'small':
        return 32
      case 'large':
        return 44
      default:
        return 36
    }
  })

  /**
   * Density via VXE CSS vars (grid uses size="mini"). Uniform cell padding —
   * VXE's --vxe-ui-table-cell-padding-mini is one value for all sides.
   * medium: 14/22/7 → 36px rows.
   */
  const CELL_TYPOGRAPHY = {
    mini: { font: 12, line: 18, pad: 5 },
    small: { font: 14, line: 22, pad: 5 },
    medium: { font: 14, line: 22, pad: 7 },
    large: { font: 14, line: 22, pad: 11 },
  } as const

  const cellTypographyStyle = computed(() => {
    const typography = CELL_TYPOGRAPHY[props.size] ?? CELL_TYPOGRAPHY.medium
    return {
      '--vxe-ui-font-family': 'var(--font-family-base)',
      '--vxe-ui-font-size-mini': `${typography.font}px`,
      '--vxe-ui-table-cell-padding-mini': `${typography.pad}px`,
      '--vxe-ui-table-row-line-height': `${typography.line}px`,
      '--vxe-ui-table-row-height-mini': `${rowHeight.value}px`,
    }
  })

  const rowConfig = computed(() => {
    return {
      isHover: true,
      keyField: '__rowIndex',
    }
  })

  const cellConfig = computed(() => (props.wrapLine ? {} : { height: rowHeight.value }))

  const columnDragEnabled = computed(() => props.columnDrag && props.columnMode === 'separate')

  const pinnedFieldSet = computed(() => {
    const pinned = new Set(props.pinnedColumnFields.filter(Boolean))
    if (props.tsColumn?.name) {
      pinned.add(props.tsColumn.name)
    }
    return pinned
  })

  const columnConfig = computed(() => ({
    resizable: props.columnResizable && props.columnMode === 'separate',
    drag: columnDragEnabled.value,
  }))

  const columnDragConfig = computed(() => {
    if (!columnDragEnabled.value) {
      return undefined
    }
    return {
      // Drag from the whole header cell; no extra handle icon in the th.
      trigger: 'cell' as const,
      showIcon: false,
      disabledMethod: ({ column }: { column?: { field?: string } }) => {
        const field = column?.field
        return !field || pinnedFieldSet.value.has(field)
      },
    }
  })

  function onColumnDragEnd() {
    if (!columnDragEnabled.value) {
      return
    }
    // collectColumn is mutated before `column-dragend`; visibleColumn updates only after
    // the subsequent parseColumns tick — reading visibleColumn here would save the old order.
    const tableColumns = gridRef.value?.getTableColumn?.()
    const source = tableColumns?.collectColumn?.length ? tableColumns.collectColumn : tableColumns?.visibleColumn || []
    const fields = source
      .map((column) => column.field)
      .filter((field): field is string => Boolean(field) && !pinnedFieldSet.value.has(field))
    if (fields.length === 0) {
      return
    }
    emit('columnOrderChange', fields)
  }

  // Drag floor only — column minWidth stays at the content estimate so VXE `fit`
  // can still distribute leftover and keep the table at 100% container width.
  const resizableConfig = {
    isDblclickAutoWidth: true,
    minWidth: COLUMN_RESIZE_MIN_WIDTH,
  }

  const showFilterMenu = computed(() => props.showContextMenu && props.columnMode === 'separate')

  /**
   * Row virtualization is decided by row count (`gt`), not by an app-level
   * "virtual vs not" flag: a 20-row page and a 20-row preview are the same table
   * for layout purposes, and a 100-row page benefits from virtual scrolling just
   * as much as an unpaginated result. `virtual: false` stays as an explicit
   * opt-out for tiny previews that rely on plain document flow.
   */
  const virtualYConfig = computed(() => ({
    enabled: props.virtual !== false,
    gt: props.virtualThreshold,
  }))

  /**
   * VXE scrolls via `.vxe-table--scroll-*-handle` (native body bars are hidden).
   * Pin size + visible so the handle track opens on overflow (macOS overlay
   * bars otherwise report 0 and the track never appears).
   */
  const SCROLLBAR_SIZE = 14
  const scrollbarConfig = {
    width: SCROLLBAR_SIZE,
    height: SCROLLBAR_SIZE,
    x: { visible: true },
    y: { visible: true },
  }

  const fieldsInput = computed(() => ({
    columns: props.columns,
    displayedColumns: props.displayedColumns,
    tsColumn: props.tsColumn,
    linkColumn: props.linkColumn,
  }))

  /**
   * Slice first, then format. Building display rows for the full result set
   * (old PaginatedDataTable did the opposite) made Traces with thousands of
   * rows × many columns freeze on every reactive pass.
   */
  const pageSourceData = computed(() => {
    if (!paginationEnabled.value) {
      return props.data
    }
    const start = (pagination.currentPage.value - 1) * pagination.pageSize.value
    return props.data.slice(start, start + pagination.pageSize.value).map((row, index) => ({
      ...row,
      __rowIndex: start + index,
    }))
  })

  const { displayData, displayDataAppended } = useDisplayRows({
    source: pageSourceData,
    fields: fieldsInput,
    columnMode: () => props.columnMode,
    paginated: () => paginationEnabled.value,
    hasMore: () => props.hasMore,
    formatted: () => props.tsToggle && tsViewStr.value,
    formatTsDisplay,
  })

  const layoutFields = computed(() => {
    if (props.columnMode !== 'separate') {
      return [props.tsColumn?.name, '__merged_message'].filter((f): f is string => Boolean(f))
    }
    return getSeparateFields(fieldsInput.value).map((item) => item.field)
  })

  /** Columns marked `flex: true` absorb leftover viewport width (minWidth). */
  const flexFields = computed(() =>
    props.columns.filter((column) => Boolean((column as ColumnType & { flex?: boolean }).flex)).map((c) => c.name)
  )

  const hideJsonNullsByColumn = ref<Record<string, boolean>>({})

  function isTimeField(field: string): boolean {
    return props.tsColumn?.name === field || isTimeColumn(props.columns.find((c) => c.name === field))
  }

  function resolveColumn(field: string): ColumnType | undefined {
    return (
      props.columns.find((column) => column.name === field) ||
      (props.tsColumn?.name === field
        ? ({
            name: field,
            data_type: props.tsColumn.data_type || 'timestamp',
            title: field,
          } as ColumnType)
        : undefined)
    )
  }

  const { userWidths, columnWidthRules } = useColumnWidths({
    props,
    slots,
    layoutFields,
    flexFields,
    displayData,
    pageSourceData,
    displayDataAppended,
    isTimeField,
    resolveColumn,
    formatTsDisplay,
    hostWidth,
    scrollbarSize: SCROLLBAR_SIZE,
    fontSize: () => CELL_TYPOGRAPHY[props.size]?.font ?? 14,
  })

  // Column virtualization is always safe: widths never depend on the DOM,
  // so off-screen columns don't need to be rendered to be sized.
  const virtualXConfig = computed(() => ({
    enabled: props.columnMode === 'separate' && layoutFields.value.length > 8,
    gt: 0,
  }))

  function getOriginalRow(row: TableData): TableData {
    const rowIndex = typeof row.__rowIndex === 'number' ? row.__rowIndex : -1
    if (rowIndex >= 0 && props.data[rowIndex]) {
      return props.data[rowIndex]
    }
    return row
  }

  function isHideJsonNulls(columnName: string): boolean {
    return hideJsonNullsByColumn.value[columnName] !== false
  }

  function toggleHideJsonNulls(columnName: string) {
    hideJsonNullsByColumn.value = {
      ...hideJsonNullsByColumn.value,
      [columnName]: !isHideJsonNulls(columnName),
    }
  }

  const contextMenu = useContextMenu({
    enabled: showFilterMenu,
    columns: () => props.columns,
    isTimeField,
    getOriginalRow,
    filterMenuKind: () => props.filterMenuKind,
    onFilter: (payload) => emit('filterConditionAdd', payload),
  })

  function resolveCellDetail(cell: HTMLElement) {
    const marked = cell.querySelector('[data-dg-field]') as HTMLElement | null
    if (!marked) {
      return null
    }
    const field = marked.dataset.dgField || ''
    const rowIndex = Number(marked.dataset.dgRow)
    if (!field || !Number.isFinite(rowIndex) || rowIndex < 0) {
      return null
    }
    const row = props.data[rowIndex]
    if (!row) {
      return null
    }
    if (field === '__merged_message') {
      const content = String(row.__merged_message || '')
      return content ? { title: 'message', content } : null
    }
    const meta = resolveColumn(field)
    const content = isTimeField(field)
      ? formatTsDisplay(row[field], meta, props.tsToggle ? undefined : false)
      : getCellString(row[field])
    return content ? { title: field, content } : null
  }

  const cellDetailApi = useCellDetail({
    rootEl,
    enabled: () => !props.wrapLine,
    resolveDetail: resolveCellDetail,
  })
  const { cellDetail, detailPopup, cellDetailVisible, cellDetailAnchorStyle, closeCellDetail, onTipEnter, onTipLeave } =
    cellDetailApi

  async function copyCellDetail() {
    const text = cellDetail.value?.content
    if (!text) {
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      Message.success(t('metrics.copiedToClipboard'))
    } catch {
      Message.error(t('dashboard.copyFailed'))
    }
  }

  function onLinkClick(columnName: string, value: string, event: Event, row?: TableData) {
    event.stopPropagation()
    const text = value.trim()
    if (!text) {
      return
    }
    emit('columnLinkClick', columnName, text, row ? getOriginalRow(row) : undefined)
  }

  function renderActionIcon(row: TableData, field: string) {
    if (!showFilterMenu.value || isTimeField(field)) {
      return null
    }
    // Same glyph as table-query sidebar (`table-menu`: #extra + rotate-90).
    return h(
      'span',
      {
        class: 'dg-cell-action',
        title: 'Filter / Copy',
        onClick: (event: MouseEvent) => contextMenu.openContextMenu(row, field, event),
      },
      [h('svg', { 'class': 'icon-14 rotate-90', 'aria-hidden': 'true' }, [h('use', { href: '#extra' })])]
    )
  }

  function renderHeader(column: ColumnType, _field: string, title: string) {
    if (isTimeColumn(column) || props.tsColumn?.name === column.name) {
      return renderTsHeader(title, { toggle: props.tsToggle, metadata: props.showColumnMetadata ? column : undefined })
    }
    if (isJsonDataType(column.data_type)) {
      const header = renderJsonHeader(column, {
        hideNulls: isHideJsonNulls(column.name),
        onToggleHideNulls: () => toggleHideJsonNulls(column.name),
      })
      return props.showColumnMetadata ? withColumnMetadata(column, header) : header
    }
    if (props.showColumnMetadata) {
      return withColumnMetadata(column, h('span', { class: 'dg-header-title' }, title))
    }
    if (column.semantic_type) {
      return renderSemanticHeader(column)
    }
    // Plain titles need a block element for text-overflow; a raw string
    // in the header slot won't ellipsis under col--ellipsis alone.
    return h('span', { class: 'dg-header-title' }, title)
  }

  function renderSeparateCell(params: { row: TableData; column: { field?: string } }) {
    const { row, column } = params
    const field = column?.field || ''
    const meta = resolveColumn(field)
    // Time columns: format from the original row so the header toggle is visible
    // even when the grid slot does not re-run through displayData alone.
    const text = isTimeField(field)
      ? formatTsDisplay(getOriginalRow(row)[field], meta, props.tsToggle ? undefined : false)
      : formatCellText(row[field], meta, isHideJsonNulls(field))
    const isLink = Boolean(props.linkColumn && field === props.linkColumn)

    const rowIndex = typeof row.__rowIndex === 'number' ? row.__rowIndex : ''
    const textNode = isLink
      ? h(
          'button',
          {
            'type': 'button',
            'class': 'dg-link',
            'data-dg-field': field,
            'data-dg-row': String(rowIndex),
            'onClick': (event: MouseEvent) => onLinkClick(field, text, event, row),
          },
          text
        )
      : h(
          'span',
          {
            'class': 'dg-cell-text',
            'data-dg-field': field,
            'data-dg-row': String(rowIndex),
          },
          text
        )

    return h('div', { class: 'dg-cell-inner' }, [textNode, renderActionIcon(row, field)])
  }

  function renderMergedCell(params: { row: TableData }) {
    const parts = (params.row.__merged_parts as { key: string; text: string; isLink: boolean }[] | undefined) || []
    const showKeys = props.columnMode === 'merged-with-keys'
    const nodes = parts.flatMap((part, index) => {
      const pieces: ReturnType<typeof h>[] = []
      if (index > 0) {
        pieces.push(h('span', ' '))
      }
      if (showKeys) {
        pieces.push(h('span', { class: 'dg-merged-key' }, `${part.key}: `))
      }
      if (part.isLink) {
        pieces.push(
          h(
            'button',
            {
              type: 'button',
              class: 'dg-link',
              onClick: (event: MouseEvent) => onLinkClick(part.key, part.text, event, params.row),
            },
            part.text
          )
        )
      } else {
        pieces.push(h('span', part.text))
      }
      return pieces
    })
    // Wrap in `.dg-cell-text` so nowrap + ellipsis apply — bare spans inside the
    // flex slot are hard-clipped by VXE with no `...`.
    const rowIndex = typeof params.row.__rowIndex === 'number' ? params.row.__rowIndex : ''
    return h('div', { class: 'dg-cell-inner dg-merged-cell' }, [
      h(
        'span',
        {
          'class': 'dg-cell-text',
          'data-dg-field': '__merged_message',
          'data-dg-row': String(rowIndex),
        },
        nodes
      ),
    ])
  }

  function hasColumnSlot(field: string) {
    return Boolean(slots[`column-${field}`])
  }

  function renderColumnSlot(params: { row: TableData; column: { field?: string } }) {
    const { row, column } = params
    const field = column?.field || ''
    const slot = slots[`column-${field}`]
    if (!slot) {
      return renderSeparateCell(params)
    }
    const meta = resolveColumn(field) || ({ name: field, data_type: '', title: field } as ColumnType)
    const original = getOriginalRow(row)
    const rowIndex = typeof row.__rowIndex === 'number' ? row.__rowIndex : 0
    return h(
      'div',
      {
        'class': 'dg-cell-inner',
        'data-dg-field': field,
        'data-dg-row': String(rowIndex),
      },
      [
        slot({
          record: original,
          rowIndex,
          column: meta,
          renderedValue: formatCellText(row[field], meta, isHideJsonNulls(field)),
          showContextMenu: showFilterMenu.value,
          handleContextMenu: (record: TableData, columnName: string, event: Event) =>
            contextMenu.openContextMenu(record, columnName, event),
        }),
        renderActionIcon(row, field),
      ]
    )
  }

  const vxeColumns = computed(() => {
    const cols = buildVxeColumns({
      columnMode: props.columnMode,
      columns: props.columns,
      displayedColumns: props.displayedColumns,
      tsColumn: props.tsColumn,
      linkColumn: props.linkColumn,
      tsCellDetail: props.tsCellDetail,
      tsToggle: props.tsToggle,
      wrapLine: props.wrapLine,
      widthRules: columnWidthRules.value,
      // Only explicit pins get `fixed: 'left'` (ts is drag-pinned separately).
      frozenFields: props.pinnedColumnFields.filter(Boolean),
      renderSeparateCell,
      renderMergedCell,
      renderHeader,
      hasColumnSlot,
      renderColumnSlot,
    })
    // New array when format toggles so VXE refreshes header + time cell slots.
    return tsViewStr.value ? cols : cols.map((col) => ({ ...col }))
  })

  function rowClassName({ row }: { row: TableData }) {
    const key = typeof row.__rowIndex === 'number' ? row.__rowIndex : null
    if (key != null && props.activeRowKey === key) {
      return 'dg-row-active'
    }
    return ''
  }

  function readableCellText(rowIndex: number, field: string): string {
    const row = props.data[rowIndex]
    if (!row) {
      return ''
    }
    if (field === '__merged_message') {
      return String(row.__merged_message || '')
    }
    const meta = resolveColumn(field)
    if (isTimeField(field)) {
      return formatTsDisplay(row[field], meta, props.tsToggle ? undefined : false)
    }
    return getCellString(row[field])
  }

  function openFocusedCell() {
    const focus = focusedCell.value
    if (!focus) {
      return
    }
    const row = props.data[focus.rowIndex]
    if (!row) {
      return
    }
    if (focus.field === props.tsColumn?.name) {
      if (props.tsCellDetail) {
        closeCellDetail()
        emit('tsCellClick', getOriginalRow(row), focus.rowIndex)
        return
      }
      if (props.tsToggle) {
        changeTsView()
        return
      }
    }
    if (isTimeField(focus.field) && props.tsToggle) {
      changeTsView()
      return
    }
    const marked = Array.from(rootEl.value?.querySelectorAll<HTMLElement>('[data-dg-field]') ?? []).find(
      (element) => element.dataset.dgField === focus.field && Number(element.dataset.dgRow) === focus.rowIndex
    )
    const cell = marked?.closest<HTMLElement>('.vxe-body--column')
    if (!marked || !cell) {
      return
    }
    const interactiveSelector = 'button, a, [role="button"], [role="link"]'
    const target = marked.matches(interactiveSelector) ? marked : marked.querySelector<HTMLElement>(interactiveSelector)
    if (target) {
      // Enter/Space on a focused cell activates the same control as a click
      // (trace links, row actions, custom link slots, ...).
      target.click()
      return
    }
    if (cell.classList.contains('dg-detail-cell')) {
      cellDetailApi.openCellDetail(cell)
    }
  }

  const { focusedCell, cellClassName, setFocusedCell, clearFocusedCell, onGridKeydown } = useCellSelection({
    enabled: () => props.enableCellCopy,
    rootEl,
    displayData,
    readableCellText,
    fields: () =>
      vxeColumns.value.map((col) => (col as { field?: string }).field).filter((field): field is string => !!field),
    scrollToRow: (row, field) => resolveGridApi()?.scrollToRow?.(row, field),
    onNavigate: closeCellDetail,
    onActivate: openFocusedCell,
  })

  watch(
    () =>
      [
        props.data,
        props.columns,
        props.displayedColumns,
        props.columnMode,
        props.tsColumn,
        pagination.currentPage.value,
      ] as const,
    () => {
      // Appends keep the focused cell; a new result set or page change cannot.
      if (!displayDataAppended.value) {
        clearFocusedCell()
      }
    }
  )

  function onCellClick({ row, column }: { row: TableData; column: { field?: string }; $event?: MouseEvent }) {
    const rowIndex = typeof row.__rowIndex === 'number' ? row.__rowIndex : -1
    const original = getOriginalRow(row)
    const field = column?.field
    const isTimestampCell = Boolean(field && props.tsColumn?.name && field === props.tsColumn.name)
    setFocusedCell(row, field)
    if (isTimestampCell && props.tsCellDetail) {
      // Timestamp click both selects the cell (copy / keyboard nav) and
      // opens the row detail.
      closeCellDetail()
      emit('tsCellClick', original, rowIndex)
      return
    }
    if (isTimestampCell) {
      if (props.tsToggle) {
        changeTsView()
      }
      return
    }
    if (field && isTimeColumn(props.columns.find((c) => c.name === field)) && props.tsToggle) {
      changeTsView()
    }
  }

  /** Wrapped rows need real heights; virtual scroll estimates the rest. */
  async function recalcRowHeights() {
    if (!props.wrapLine || displayData.value.length === 0) {
      return
    }
    const api = resolveGridApi()
    if (!api || typeof api.recalcRowHeight !== 'function') {
      return
    }
    await nextTick()
    const sample = displayData.value.slice(0, Math.min(displayData.value.length, 100))
    await Promise.resolve(api.recalcRowHeight(sample))
  }

  const loadMore = useLoadMore({
    rootEl,
    rowHeight: () => rowHeight.value,
    hasMore: () => props.hasMore && !paginationEnabled.value,
    loadingMore: () => props.loadingMore,
    failed: () => props.loadMoreFailed,
    wrapLine: () => props.wrapLine,
    data: () => props.data,
    request: () => emit('reachEnd'),
    onScrollActivity: () => {
      closeCellDetail()
    },
  })

  onMounted(() => {
    loadMore.checkViewportFilled()
  })

  // ── User column resize ──────────────────────────────────────────────────────
  // VXE emits `column-resizable-change` continuously while dragging. Rebuilding the
  // column set mid-drag cancels VXE's resize handle (the trap the old Arco table fell
  // into), so collect the values and commit once the drag goes quiet.
  const pendingResize = new Map<string, number>()
  let resizeCommitTimer: ReturnType<typeof setTimeout> | null = null

  function commitColumnResize() {
    resizeCommitTimer = null
    if (pendingResize.size === 0) {
      return
    }
    const next = { ...userWidths.value }
    pendingResize.forEach((px, field) => {
      next[field] = px
    })
    pendingResize.clear()
    userWidths.value = next
  }

  function onColumnResizeChange(params: { column?: { field?: string }; resizeWidth?: number }) {
    const field = params?.column?.field
    const width = Number(params?.resizeWidth)
    if (!field || !Number.isFinite(width) || width <= 0) {
      return
    }
    pendingResize.set(field, Math.round(width))
    if (resizeCommitTimer) {
      clearTimeout(resizeCommitTimer)
    }
    resizeCommitTimer = setTimeout(commitColumnResize, 250)
  }

  onBeforeUnmount(() => {
    if (resizeCommitTimer) {
      clearTimeout(resizeCommitTimer)
      resizeCommitTimer = null
    }
  })

  watch(
    () => props.data.length,
    () => {
      loadMore.checkViewportFilled()
    }
  )

  watch(
    () => [props.hasMore, props.loadingMore] as const,
    () => {
      loadMore.checkViewportFilled()
    },
    { immediate: true }
  )

  // Columns get their widths from the data (no DOM measurement), so a result set
  // change only needs to re-run the row-height pass for wrapped rows.
  function onDataRendered() {
    recalcRowHeights()
  }

  watch(
    () => [props.data[0], props.wrapLine] as const,
    () => {
      if (props.wrapLine) {
        nextTick(recalcRowHeights)
      }
    },
    { immediate: true }
  )

  watch(
    () =>
      [
        props.data,
        props.data.length,
        props.columns,
        props.displayedColumns,
        props.columnMode,
        props.tsColumn,
        props.wrapLine,
      ] as const,
    () => {
      closeCellDetail()
    }
  )
</script>

<style lang="less" scoped>
  .data-grid {
    height: 100%;
    width: 100%;
    min-height: 0;
    overflow: hidden;
    position: relative;
    display: flex;
    flex-direction: column;

    &--auto-height {
      height: auto;
      overflow: visible;

      .dg-grid-host {
        flex: none;
        overflow: visible;
      }
    }

    .dg-grid-host {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    .dg-loading {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 100%;
      background: rgba(255, 255, 255, 0.6);
    }

    .dg-empty-icon {
      width: 52px;
      height: 52px;
    }

    :deep(.dg-empty .arco-empty-description) {
      font-family: var(--font-mono);
      font-size: var(--gpt-font-lg, 14px);
    }

    :deep(.vxe-table),
    :deep(.vxe-grid) {
      // Brand → VXE theme vars. Density (--vxe-ui-font-size-mini,
      // cell-padding-mini, row-line-height, row-height-mini) comes from
      // cellTypographyStyle on the root. Header font-color must be set here:
      // VXE resolves it at :root from --vxe-ui-font-color before it reaches us.
      --vxe-ui-table-header-background-color: var(--gpt-table-head-bg, #eeecf0);
      // Match table-query data-view (`.arco-table-th { color: primary }`), not
      // the lighter Arco theme default (`@table-color-text-header-cell: secondary`).
      --vxe-ui-table-header-font-color: var(--gpt-text-primary, #473460);
      --vxe-ui-table-header-font-weight: 600;
      --vxe-ui-table-row-hover-background-color: var(--gpt-table-row-hover-bg, rgba(112, 47, 237, 0.08));
      --vxe-ui-table-row-current-background-color: var(--gpt-nav-active-bg, rgba(112, 47, 237, 0.1));
      --vxe-ui-font-color: var(--gpt-text-primary, #473460);
      --vxe-ui-table-border-color: var(--gpt-border-subtle, rgba(71, 52, 96, 0.05));
      --vxe-ui-table-resizable-drag-line-color: var(--gpt-main-dark, #473460);
      // Match scrollbarConfig so the scroll-handle track has a non-zero size.
      --vxe-ui-table-view-scrollbar-width: 14px;
      --vxe-ui-table-view-scrollbar-height: 14px;
    }

    // Active row: bg mirrors --vxe-ui-table-row-current-background-color;
    // 3px inset has no VXE equivalent.
    :deep(.dg-row-active) {
      background-color: var(--vxe-ui-table-row-current-background-color) !important;
    }

    // Keep the row indicator from doubling up with the focused-cell border
    // when the first column itself is the focused timestamp cell.
    :deep(.dg-row-active > .vxe-body--column:first-child:not(.dg-cell-focused)) {
      box-shadow: inset 3px 0 0 var(--gpt-nav-active-indicator, #702fed);
    }

    :deep(.dg-cell-inner) {
      position: relative;
      display: flex;
      align-items: center;
      min-width: 0;
      width: 100%;
      gap: 4px;
    }

    :deep(.vxe-body--column.dg-detail-cell) {
      cursor: default;
    }

    .dg-cell-detail-anchor {
      position: fixed;
      z-index: -1;
      margin: 0;
      opacity: 0;
      pointer-events: none;
    }

    :deep(.dg-cell-text) {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    :deep(.dg-ts-th) {
      cursor: pointer;
      // Icon + accent text only — no semantic pill background.
      background-color: transparent;
    }

    :deep(.dg-ts-th--static) {
      cursor: default;
    }

    // Column-drag headers: unified pointer (incl. nested pills). No color / grab hint.
    :deep(.col--drag-cell .vxe-header--column.is--drag-active),
    :deep(.col--drag-cell .vxe-header--column.is--drag-active:active),
    :deep(.col--drag-cell .vxe-header--column.is--drag-active .vxe-cell),
    :deep(.col--drag-cell .vxe-header--column.is--drag-disabled) {
      color: var(--vxe-ui-table-header-font-color);
      cursor: pointer !important;
    }

    :deep(.col--drag-cell .vxe-header--column.is--drag-active .vxe-cell *) {
      cursor: pointer !important;
    }

    // First/last column edge — align with page/toolbar content; no VXE API.
    :deep(.dg-edge-left > .vxe-cell) {
      padding-left: 16px;
    }

    :deep(.dg-edge-right > .vxe-cell) {
      padding-right: 16px;
    }

    :deep(.dg-link) {
      color: var(--gpt-accent-ts);
      cursor: pointer;
      background: none;
      border: none;
      padding: 0;
      font: inherit;
      text-align: left;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 100%;
    }

    :deep(.dg-merged-key) {
      color: var(--gpt-text-muted);
    }

    :deep(.json-column-th-action) {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 14px;
      height: 14px;
      margin-left: 2px;
      border-radius: 2px;
      cursor: pointer;
      color: var(--gpt-text-muted);
      opacity: 0.75;

      &:hover {
        opacity: 1;
        background: var(--color-fill-2);
        color: var(--gpt-text-primary);
      }
    }

    // A separate flex row keeps both the last record and the scrollbar accessible.
    .dg-load-more {
      flex: 0 0 26px;
      display: flex;
      gap: var(--gpt-gap-xs, 4px);
      align-items: center;
      justify-content: center;
      font-size: var(--gpt-font-base, 12px);
      color: var(--gpt-link-color, #702fed);
      background: var(--gpt-bg-panel, #fff);
      border: 0;
      border-top: 1px solid var(--gpt-border-subtle, rgba(71, 52, 96, 0.05));

      &:focus-visible {
        outline: 2px solid currentColor;
        outline-offset: -2px;
      }
      cursor: pointer;
      user-select: none;

      &:hover {
        background: linear-gradient(var(--gpt-nav-active-bg), var(--gpt-nav-active-bg)), var(--gpt-bg-panel, #fff);
      }

      &.is-loading {
        color: var(--gpt-text-secondary, #8b7ba8);
        cursor: default;
      }

      &.is-loading:hover {
        background: var(--gpt-bg-panel, #fff);
      }
    }

    .dg-load-more__icon {
      width: 12px;
      height: 12px;
      color: currentColor;
      fill: currentColor;
    }

    // Overlay — does not steal wrap-mode text width on hover. Matches table-query
    // sidebar menu glyph (`#extra` + rotate-90).
    :deep(.dg-cell-action) {
      position: absolute;
      top: 50%;
      right: 2px;
      z-index: 1;
      display: none;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 16px;
      margin-top: -8px;
      cursor: pointer;
      color: var(--gpt-main-purple, #702fed);
      // Soft plate so the icon stays readable over cell text.
      background: linear-gradient(90deg, transparent, var(--gpt-bg-panel, #fff) 35%);
    }

    // Only the hovered cell shows its action icon (legacy Arco parity) — not the
    // whole hovered row.
    :deep(.vxe-body--column:hover .dg-cell-action) {
      display: inline-flex;
    }

    :deep(.dg-cell-action:hover) {
      color: var(--gpt-brand-900, #473460);
    }

    // VXE default `.vxe-cell { white-space: pre-line; word-break: break-all }`
    // collapses auto-measure (~40px). No VXE var to disable — keep this override.
    :deep(.vxe-header--column .vxe-cell),
    :deep(.vxe-body--column .vxe-cell) {
      white-space: nowrap;
      word-break: normal;
    }

    // Custom header slots are outside `.vxe-cell--title`; let flex children shrink.
    :deep(.vxe-header--column.col--ellipsis .vxe-cell--wrapper) {
      min-width: 0;
    }

    &--metadata :deep(.vxe-header--column .vxe-cell--wrapper),
    &--metadata :deep(.vxe-header--column .vxe-cell--title) {
      flex: 1;
      min-width: 0;
    }

    :deep(.dg-metadata-trigger) {
      display: flex;
      align-items: center;
      width: 100%;
      min-width: 0;
      gap: var(--gpt-gap-xs);
    }

    :deep(.dg-tag-icon) {
      flex-shrink: 0;
      color: var(--gpt-semantic-tag);
    }

    :deep(.vxe-header--column .dg-header-title) {
      display: block;
      min-width: 0;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    :deep(.vxe-body--column.dg-cell-focused) {
      position: relative;
    }

    :deep(.vxe-body--column.dg-cell-focused)::after {
      content: '';
      position: absolute;
      inset: 0;
      border: 1px solid var(--gpt-brand-700, #6b4f8a);
      pointer-events: none;
      z-index: 1;
    }

    &--cell-copy {
      outline: none;

      :deep(.vxe-body--column) {
        cursor: cell;
      }

      // Timestamp and link cells keep their action cursor; copy mode only
      // applies to plain data cells.
      :deep(.vxe-body--column.timestamp-cell--toggle),
      :deep(.vxe-body--column.ts-cell-detail-link),
      :deep(.vxe-body--column.dg-link-col) {
        cursor: pointer;
      }
    }

    &--wrap {
      :deep(.vxe-body--column .vxe-cell),
      :deep(.dg-cell-text) {
        white-space: pre-wrap;
        word-break: break-word;
        line-height: 1.4;
        text-overflow: clip;
        overflow: visible;
      }

      :deep(.dg-cell-action) {
        top: 4px;
        margin-top: 0;
      }
    }
  }
</style>

<style lang="less">
  .dg-cell-detail-popover {
    max-width: 600px;
    padding: 0;

    .dg-cell-detail {
      display: flex;
      padding: 10px;
      min-width: 220px;
      flex-direction: column;
      gap: 6px;
      user-select: text;
      -webkit-user-select: text;
    }

    .dg-cell-detail__header {
      display: flex;
      gap: 8px;
      align-items: center;
      justify-content: space-between;
    }

    .dg-cell-detail__title {
      flex: 1;
      min-width: 0;
      color: var(--color-text-2, #4e5969);
      font-size: 12px;
      font-weight: 600;
      word-break: break-word;
      user-select: text;
      -webkit-user-select: text;
    }

    .dg-cell-detail__copy {
      flex-shrink: 0;
      width: 24px;
      height: 24px;
      padding: 0;
      color: var(--gpt-link-color);
      font-size: 14px;
      user-select: none;
    }

    .dg-cell-detail__content {
      max-height: 40vh;
      margin: 0;
      overflow: auto;
      color: var(--color-text-1, #1d2129);
      font-family: inherit;
      font-size: 12px;
      line-height: 1.5;
      cursor: text;
      user-select: text;
      -webkit-user-select: text;
      white-space: pre-wrap;
      word-break: break-word;
    }
  }

  .json-column-menu-item {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    min-width: 140px;
  }

  .json-column-menu-check {
    margin-left: auto;
    color: var(--gpt-accent, var(--color-primary));
    font-weight: 600;
  }
</style>
