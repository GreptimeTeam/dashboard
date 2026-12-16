import { computed, isRef, ref, watch, type MaybeRef, type Ref, type WatchSource } from 'vue'
import type { DrilldownContext } from '@/observability/context'
import { fetchLogsRows } from '@/observability/adapters/logs'
import useSignalQuery from '@/observability/use-signal-query'
import type { ColumnType, TSColumn } from '@/types/query'
import { isCursorInsideFrozenWindow, type FrozenUnixRange } from '@/utils/log-keyset-window'

/** Rows fetched per page — matches the Grafana logs line limit (1000). */
const DEFAULT_PAGE_SIZE = 1000

/**
 * Drilldown logs table data: initial fetch + keyset append for infinite scroll.
 * Time window is frozen on `load()`; `loadMore` keysets inside that window only
 * and never rewrites toolbar time.
 */
export default function useDrilldownLogsTable(
  ctx: DrilldownContext,
  options: {
    labelCol?: Ref<string | undefined>
    labelValue?: Ref<string | undefined>
    /** Panel-local legend selection. Empty shows every level. */
    levels?: Ref<string[]>
    pageSize?: number
    onSchemaChange?: () => void
    /** When false, one fetch only (overview preview). */
    infinite?: boolean
    /** Restrict SELECT columns. Empty or unset means the full schema. */
    columns?: MaybeRef<string[] | undefined>
    /** Extra AND clause applied to this table only. */
    extraWhere?: MaybeRef<string | undefined>
    /** Visibility / view guards for the reactive load pipeline. Default true. */
    queryEnabled?: WatchSource<boolean> | (() => boolean)
    /** Extra signature inputs beyond shared query deps and table options. */
    queryParams?: () => unknown
  } = {}
) {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  const infinite = options.infinite !== false

  function resolveColumns(): string[] | undefined {
    const raw = options.columns
    if (raw == null) {
      return undefined
    }
    return isRef(raw) ? raw.value : raw
  }

  function resolveExtraWhere(): string | undefined {
    const raw = options.extraWhere
    if (raw == null) {
      return undefined
    }
    return isRef(raw) ? raw.value : raw
  }
  const loading = ref(false)
  const loadingMore = ref(false)
  const tableColumns = ref<ColumnType[]>([])
  const tableData = ref<Array<Record<string, unknown>>>([])
  const tsColumn = ref<TSColumn | null>(null)
  const hasMore = ref(false)
  const totalRows = ref<string | null>(null)
  /** Absolute unix window from the last `load()` — shared by every loadMore page. */
  const frozenUnixRange = ref<FrozenUnixRange | null>(null)
  let totalRequest: AbortController | undefined

  const displayedColumns = computed(() => tableColumns.value.map((column) => column.name))

  /**
   * The table cannot build its SQL before the logs field map resolves the time role.
   * Waiting here (instead of leaving `loading` true and returning) keeps a table that
   * mounted mid-restore — e.g. jumping traces → logs detail with a filter — from spinning
   * forever with no request in flight. Binder seeds the time role on bind.
   */
  function waitForTimeRole(timeoutMs = 1500): Promise<void> {
    if (ctx.semantics.logs.fieldMap.value.time) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout>
      const stop = watch(
        () => ctx.semantics.logs.fieldMap.value.time,
        (value) => {
          if (!value) {
            return
          }
          stop()
          clearTimeout(timer)
          resolve()
        }
      )
      timer = setTimeout(() => {
        stop()
        if (!ctx.semantics.logs.fieldMap.value.time) {
          console.warn('Logs field map did not resolve a time column; loading table anyway.')
        }
        resolve()
      }, timeoutMs)
    })
  }

  function oldestTs(): unknown | undefined {
    const name = tsColumn.value?.name
    if (!name || !tableData.value.length) {
      return undefined
    }
    const last = tableData.value[tableData.value.length - 1]
    return last?.[name]
  }

  function snapshotUnixRange(): FrozenUnixRange | null {
    const live = ctx.query.unixTimeRange()
    if (live.length !== 2) {
      return null
    }
    const start = Number(live[0])
    const end = Number(live[1])
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return null
    }
    return [start, end]
  }

  let queryVersion = 0

  async function load() {
    queryVersion += 1
    loadingMore.value = false
    totalRequest?.abort()
    totalRequest = undefined
    totalRows.value = null
    if (!ctx.semantics.logs.table.value) {
      tableColumns.value = []
      tableData.value = []
      tsColumn.value = null
      hasMore.value = false
      frozenUnixRange.value = null
      return
    }
    // Refresh / URL detail opens before bind finishes — wait for time role.
    if (!ctx.semantics.logs.fieldMap.value.time) {
      loading.value = true
      await waitForTimeRole()
      if (!ctx.semantics.logs.table.value) {
        tableColumns.value = []
        tableData.value = []
        tsColumn.value = null
        hasMore.value = false
        loading.value = false
        frozenUnixRange.value = null
        return
      }
    }

    loading.value = true
    const window = snapshotUnixRange()
    frozenUnixRange.value = window
    try {
      const rows = await fetchLogsRows(ctx, {
        labelCol: options.labelCol?.value,
        value: options.labelValue?.value,
        levels: options.levels?.value,
        limit: pageSize,
        columns: resolveColumns(),
        extraWhere: resolveExtraWhere(),
        unixRange: window,
      })
      tableColumns.value = rows.columns
      tableData.value = rows.data
      tsColumn.value = rows.tsColumn
      hasMore.value = infinite && rows.hasMore
      if (!hasMore.value) {
        // A short page is the whole matching set; no COUNT(*) needed.
        totalRows.value = String(rows.data.length)
      } else if (rows.fetchTotal) {
        const controller = new AbortController()
        totalRequest = controller
        const version = queryVersion
        rows
          .fetchTotal(controller.signal)
          .then((total) => {
            if (!controller.signal.aborted && version === queryVersion) totalRows.value = total ?? null
          })
          .catch(() => {
            if (!controller.signal.aborted && version === queryVersion) totalRows.value = null
          })
          .finally(() => {
            if (totalRequest === controller) totalRequest = undefined
          })
      }
    } catch (error) {
      console.error('Failed to load drilldown logs', error)
      tableColumns.value = []
      tableData.value = []
      tsColumn.value = null
      hasMore.value = false
    } finally {
      loading.value = false
    }
  }

  async function loadMore() {
    if (!infinite || loading.value || loadingMore.value || !hasMore.value) {
      return
    }
    const beforeTs = oldestTs()
    if (beforeTs === undefined || beforeTs === null) {
      hasMore.value = false
      return
    }
    const window = frozenUnixRange.value
    if (window && !isCursorInsideFrozenWindow(beforeTs, window, 'older')) {
      hasMore.value = false
      return
    }
    const version = queryVersion
    loadingMore.value = true
    try {
      const rows = await fetchLogsRows(ctx, {
        labelCol: options.labelCol?.value,
        value: options.labelValue?.value,
        levels: options.levels?.value,
        limit: pageSize,
        beforeTs,
        keyOffset: tableData.value.length,
        columns: resolveColumns(),
        extraWhere: resolveExtraWhere(),
        unixRange: window,
      })
      if (version !== queryVersion) return
      if (!rows.columns.length) {
        hasMore.value = false
        return
      }
      const current = tableColumns.value
      const sameSchema =
        tsColumn.value?.name === rows.tsColumn?.name &&
        tsColumn.value?.data_type === rows.tsColumn?.data_type &&
        current.length === rows.columns.length &&
        current.every((column, index) => {
          const next = rows.columns[index]
          return column.name === next.name && column.data_type === next.data_type
        })
      if (!sameSchema) {
        hasMore.value = false
        options.onSchemaChange?.()
        return
      }
      // Keep the original column references so VXE retains the scroll position.
      if (rows.data.length) tableData.value = [...tableData.value, ...rows.data]
      const tip = oldestTs()
      const stillInside = !window || isCursorInsideFrozenWindow(tip, window, 'older')
      hasMore.value = stillInside && rows.hasMore
    } catch (error) {
      console.error('Failed to load more drilldown logs', error)
    } finally {
      if (version === queryVersion) loadingMore.value = false
    }
  }

  useSignalQuery(ctx, 'logs', {
    enabled: options.queryEnabled,
    params: () => ({
      labelCol: options.labelCol?.value,
      labelValue: options.labelValue?.value,
      levels: options.levels?.value,
      columns: resolveColumns(),
      extraWhere: resolveExtraWhere(),
      ...(options.queryParams ? { extra: options.queryParams() } : {}),
    }),
    run: () => load(),
  })

  return {
    loading,
    loadingMore,
    tableColumns,
    tableData,
    tsColumn,
    hasMore,
    totalRows,
    displayedColumns,
    load,
    loadMore,
  }
}
