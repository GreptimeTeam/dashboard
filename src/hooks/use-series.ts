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
import { relativePromRange, resolutionStepSeconds } from '@/utils/promql-range'
import useTimeRange from '@/hooks/use-time-range'
import i18n from '@/locale'
import { useSignalDatabase } from '@/observability/signal-database'

const metricsDatabase = useSignalDatabase('metrics')

const queryLoading = ref(false)
const currentQuery = ref('')
const currentTimeRange = ref<number[]>([])
const rangeQueryResult = ref<Array<any>>(null)
const instantQueryResult = ref<Array<any>>(null)
const queryStep = ref<number>()
const currentStep = ref(0)
const instantQueryTime = ref<Date | null>(null)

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

  // Only relative refreshes follow the query step. Keep explicit pan bounds intact.
  const [rawStart, rawEnd] = unixTimeRange()
  const stepValue = currentStep.value || resolutionStepSeconds(rawEnd - rawStart)
  queryStep.value = stepValue
  const duration = rawEnd - rawStart
  const actualTimeRange =
    rangeTime.value.length === 2 ? [rawStart, rawEnd] : relativePromRange(rawEnd, duration, stepValue)

  currentTimeRange.value = actualTimeRange
  const [start, end] = actualTimeRange

  return executeRangeQuery(query, start, end, stepValue)
}

// eslint-disable-next-line import/prefer-default-export
export function useSeries() {
  return {
    currentQuery,
    currentTimeRange,
    rangeQueryResult,
    instantQueryResult,
    queryLoading,
    instantQueryTime,
    rangeTime,
    time,
    unixTimeRange,
    queryStep,
    currentStep,
    executeQuery,
    executeInstantQuery,
    executeRangeQuery,
  }
}
