import { ref, reactive, computed, watch, shallowRef, shallowReactive, onScopeDispose } from 'vue'
import { DEFAULT_SCROLL_PAGE_SIZE } from '@/utils/time-keyset'
import { replaceTimePlaceholders } from '@/utils/sql'
import { freezeUnixTimeRange } from '@/utils/log-keyset-window'
import { getEffectiveTimezone } from '@/utils/timezone'
import { useAppStore } from '@/store'
import { prepareScrollQuery, readFirstPage } from '@/services/scroll-query'
import { createResultRowsMapper } from '@/utils/table-normalizer'
import { parseTimePagingSelect } from '@/utils/table-query-paging'
import type { ResultType } from '@/store/modules/code-run/types'
import type { ColumnType, QueryState } from '@/types/query'
import loadMoreTableQueryResult, { cancelTableQueryRequests, fetchTableQueryTotal } from './use-table-query-load-more'

const useQueryExecution = (builder, textEditor, timeRange, scrollPaging = false) => {
  const editorType = ref<'builder' | 'text'>('builder')
  const queryState = reactive<QueryState>({
    editorType: 'builder',
    tsColumn: null,
    table: '',
    timeRangeValues: [],
    time: 10,
    rangeTime: [],
    frozenUnixRange: null,
    limit: 1000,
    orderBy: 'DESC',
    sourceState: builder.builderFormState,
    sql: '',
    generateSql: () => {
      return ''
    },
  })
  const loading = ref(false)
  const columns = shallowRef<ColumnType[]>([])
  const rows = shallowRef<any[]>([])
  const active = shallowRef<ResultType>()
  const paging = computed(() => active.value?.paging)
  const loadingMore = computed(() => paging.value?.mode === 'time' && !!paging.value.loadingMore)
  const loadMoreFailed = computed(() => paging.value?.mode === 'time' && !!paging.value.failed)
  const hasMore = computed(() => !!paging.value?.hasMore)
  const limitNotice = computed(() => active.value?.limitNotice)
  const totalRowCount = computed(() => {
    if (!active.value || limitNotice.value === 'preview') return null
    return paging.value?.mode === 'time' ? paging.value.totalRows ?? null : active.value.records.rows.length
  })
  let request: AbortController | undefined
  function cancel() {
    request?.abort()
    if (active.value) cancelTableQueryRequests(active.value)
    active.value = undefined
  }
  onScopeDispose(cancel)

  const mapLogRows = createResultRowsMapper((row, schema) =>
    Object.fromEntries(schema.map(({ name }, index) => [name, row[index]]))
  )
  function showRows(result: ResultType) {
    rows.value = mapLogRows(result)
    return rows.value
  }

  function getCurrentStateProp(prop: string) {
    if (editorType.value === 'builder') {
      return builder.builderFormState[prop]
    }
    return textEditor.textEditorState[prop]
  }

  /**
   * The text editor has no DB selector of its own. Follow the builder/signal DB so
   * switching builder → text never executes the same SQL against another database.
   */
  function getExecutionDatabase(): string | undefined {
    const stateDatabase = getCurrentStateProp('database') as string | undefined
    return stateDatabase || builder.builderFormState.database || undefined
  }

  async function executeQuery(isNewQuery = true) {
    let currentSql = ''
    if (!isNewQuery) {
      currentSql = queryState.sql
    } else {
      currentSql =
        editorType.value === 'builder'
          ? builder.generateSql(builder.builderFormState, timeRange.timeRangeValues.value)
          : textEditor.textEditorState.sql
    }
    if (getCurrentStateProp('table') !== queryState?.table) {
      columns.value = []
      rows.value = []
    }
    // Freeze absolute bounds once per Run/refresh so loadMore never re-evaluates
    // relative `now()` - Interval and never mutates toolbar time.
    const frozen = freezeUnixTimeRange({
      time: timeRange.time.value,
      rangeTime: timeRange.rangeTime.value,
    })
    queryState.frozenUnixRange = frozen

    if (isNewQuery) {
      // Update queryState directly since it's reactive
      Object.assign(queryState, {
        editorType: editorType.value,
        sql: currentSql,
        tsColumn: getCurrentStateProp('tsColumn'),
        table: getCurrentStateProp('table'),
        database: getExecutionDatabase(),
        timeRangeValues: [...timeRange.timeRangeValues.value],
        time: timeRange.time.value,
        rangeTime: [...timeRange.rangeTime.value],
        frozenUnixRange: frozen,
        sourceState: {
          ...(editorType.value === 'builder' ? builder.builderFormState : textEditor.textEditorState),
        },
        generateSql: editorType.value === 'builder' ? builder.generateSql : textEditor.generateSql,
        orderBy: getCurrentStateProp('orderBy'),
        limit: getCurrentStateProp('limit'),
      })
    }

    // Process $timestart and $timeend in the SQL string
    const currentTimeRanges = timeRange.timeRangeValues.value
    currentSql = replaceTimePlaceholders(currentSql, currentTimeRanges)
    if (!currentSql) return []

    cancel()
    const controller = new AbortController()
    request = controller
    const { signal } = controller
    const app = useAppStore()
    const database = queryState.database ?? app.database
    const timezone = getEffectiveTimezone(app.userTimezone)
    loading.value = true
    try {
      const { default: editorAPI } = await import('@/api/editor')
      // Only the builder owns its trailing LIMIT. Text SQL always keeps its own bound.
      let pageSize = DEFAULT_SCROLL_PAGE_SIZE
      if (scrollPaging && queryState.editorType === 'builder') {
        const match = / LIMIT (\d+)$/i.exec(currentSql)
        const size = Number(match?.[1])
        const base = currentSql.slice(0, match?.index)
        if (match && size >= 1 && size <= DEFAULT_SCROLL_PAGE_SIZE && parseTimePagingSelect(base)) {
          currentSql = base
          pageSize = size
        }
      }
      const query = scrollPaging
        ? await prepareScrollQuery(currentSql, database, signal, { pageSize, previewLimit: pageSize })
        : undefined
      if (signal.aborted) return []
      const response = await editorAPI.runSQL(query?.execSql ?? currentSql, database, {
        signal,
        headers: { 'x-greptime-timezone': timezone },
      })
      if (signal.aborted) return []
      const records = response.output?.[0]?.records
      if (!records) return []
      const result: ResultType = shallowReactive({
        key: 0,
        type: 'sql',
        database,
        timezone,
        dimensionsAndXName: { dimensions: [], xAxis: '' },
        ...(query ? readFirstPage(query, records) : { records }),
      })
      if (result.paging) result.paging = reactive(result.paging)
      active.value = result
      columns.value = records.schema.column_schemas.map((col) => ({ ...col, title: col.name }))
      fetchTableQueryTotal(result)
      return showRows(result)
    } catch (error) {
      if (signal.aborted) return []
      throw error
    } finally {
      if (request === controller) loading.value = false
    }
  }

  async function loadMore() {
    const result = active.value
    if (!result || loading.value || loadingMore.value || !hasMore.value) return
    await loadMoreTableQueryResult(result)
    if (result === active.value && !loadMoreFailed.value) showRows(result)
  }

  async function exportToCSV(limit?: number) {
    let currentQuery = queryState.sql
    // Process $timestart and $timeend in the SQL string
    const currentTimeRanges = timeRange.timeRangeValues.value
    if (currentTimeRanges.length === 2) {
      const [startTs, endTs] = currentTimeRanges
      currentQuery = replaceTimePlaceholders(currentQuery, [startTs, endTs])
    }
    if (!currentQuery || !queryState.table) {
      return
    }

    // Update LIMIT if provided
    if (limit !== undefined) {
      const { updateLimitInSql } = await import('@/views/dashboard/logs/query/until')
      currentQuery = updateLimitInSql(currentQuery, limit)
    }

    try {
      const { default: editorAPI } = await import('@/api/editor')
      const result = await editorAPI.runSQLWithCSV(currentQuery)
      const { default: fileDownload } = await import('js-file-download')
      const filename = queryState.table || 'query-result'
      fileDownload(result as unknown as string, `${filename}.csv`)
    } catch (error) {
      console.error('Export failed:', error)
      throw error
    }
  }

  watch(editorType, (newMode: 'builder' | 'text') => {
    if (newMode === 'text' && builder.builderFormState.table) {
      textEditor.textEditorState.sql = builder.generateSql(builder.builderFormState, timeRange.timeRangeValues.value)
    }
  })

  return {
    editorType,
    executeQuery,
    loadMore,
    exportToCSV,
    queryState,
    loading,
    loadingMore,
    loadMoreFailed,
    limitNotice,
    returnedCount: computed(() => active.value?.records.rows.length ?? 0),
    hasMore,
    columns,
    rows,
    totalRowCount,
  }
}

export default useQueryExecution
