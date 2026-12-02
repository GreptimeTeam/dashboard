/**
 * Composable for managing PromQL queries and time series data
 * Handles both instant queries (for table data) and range queries (for charts)
 * with automatic time range alignment and step calculation
 *
 * Module-level state (like `useQueryCode`) so Query Guide can call the same
 * `executeQuery` / `executeInstantQuery` the Metrics page uses — no page registry.
 */
import { ref } from 'vue'
import { executePromQL, executePromQLRange } from '@/api/metrics'
import useTimeRange from '@/hooks/use-time-range'
import i18n from '@/locale'
import { useSignalDatabase } from '@/observability/signal-database'

export interface SeriesQueryResult {
  status: string
  data: {
    resultType: string
    result: any[]
  }
}

export interface SeriesRangeResult {
  status: string
  data: {
    resultType: string
    result: any[]
  }
}

const metricsDatabase = useSignalDatabase('metrics')

const queryLoading = ref(false)
const currentQuery = ref('')
const currentTimeRange = ref<number[]>([])
const queryResult = ref<SeriesQueryResult | null>(null)
const rangeQueryResult = ref<Array<any>>(null)
const instantQueryResult = ref<Array<any>>(null)
const queryStep = ref<number>()
const currentStep = ref(0)
const instantQueryTime = ref<Date | null>(null)
const previousQuery = ref('')
const previousStep = ref<number>()

const timeRangeState = useTimeRange({ time: 10 })
const { rangeTime, time, unixTimeRange } = timeRangeState

const executeInstantQuery = async (query: string, timestamp?: Date) => {
  currentQuery.value = query

  const queryTime = timestamp || instantQueryTime.value || new Date()
  const unixTimestamp = Math.floor(queryTime.getTime() / 1000).toString()

  const response = await executePromQL(query, unixTimestamp, metricsDatabase.value)

  instantQueryResult.value = response.data.result
  return response.data
}

const executeRangeQuery = async (query: string, start?: number, end?: number, step?: number) => {
  try {
    queryLoading.value = true
    currentQuery.value = query

    const response = await executePromQLRange(
      query,
      (start || 0).toString(),
      (end || 0).toString(),
      (step || 1).toString(),
      metricsDatabase.value
    )

    rangeQueryResult.value = response.data.result
    return response.data
  } finally {
    queryLoading.value = false
  }
}

const executeQuery = async (query: string) => {
  if (!query.trim()) {
    throw new Error(i18n.global.t('metrics.queryEmpty'))
  }

  const timeRange = unixTimeRange()
  const stepValue = currentStep.value || 1
  queryStep.value = stepValue
  const isSameQuery = previousQuery.value === query && previousStep.value === stepValue

  let actualTimeRange: number[]

  if (isSameQuery) {
    const [rawStart, rawEnd] = timeRange
    const duration = rawEnd - rawStart
    const alignedEnd = Math.floor(rawEnd / stepValue) * stepValue
    const alignedStart = alignedEnd - duration
    actualTimeRange = [alignedStart, alignedEnd]
  } else {
    const [rawStart, rawEnd] = timeRange
    const duration = rawEnd - rawStart
    const alignedEnd = Math.floor(rawEnd / stepValue) * stepValue
    const alignedStart = alignedEnd - duration
    actualTimeRange = [alignedStart, alignedEnd]
  }

  previousQuery.value = query
  previousStep.value = stepValue
  currentTimeRange.value = actualTimeRange
  const [start, end] = actualTimeRange

  return executeRangeQuery(query, start, end, stepValue)
}

export function useSeries() {
  return {
    currentQuery,
    currentTimeRange,
    queryResult,
    rangeQueryResult,
    instantQueryResult,
    queryLoading,
    instantQueryTime,
    rangeTime,
    time,
    previousQuery,
    previousStep,
    unixTimeRange,
    queryStep,
    currentStep,
    executeQuery,
    executeInstantQuery,
    executeRangeQuery,
  }
}
