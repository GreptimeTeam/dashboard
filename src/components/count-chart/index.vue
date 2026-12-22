<template lang="pug">
.count-chart(ref="container")
  TimeSeriesChart(
    v-if="result"
    height="120px"
    :options="chartOptions"
    :bar-width-ms="result.stepMs / 2"
    @time-range-change="emit('timeRangeUpdate', $event)"
  )
  ResultState.count-placeholder(v-if="!result || loading" :loading="loading" :overlay="!!result")
</template>

<script setup name="CountChart" lang="ts">
  import ResultState from '@/components/result-toolbar/ResultState.vue'
  import { computed, ref, shallowRef } from 'vue'
  import { useElementSize, watchDebounced } from '@vueuse/core'
  import TimeSeriesChart from '@/components/time-series-chart/index.vue'
  import { panelAxisLabel, panelSplitLine } from '@/components/time-series-chart/panel'
  import { timeAxis, timeSeriesYAxisLine, timeTooltip } from '@/components/time-series-chart/option'
  import type { EChartsOption } from 'echarts'
  import editorAPI from '@/api/editor'
  import type { QueryState } from '@/types/query'
  import { replaceTimePlaceholders, getTableRefForSql } from '@/utils/sql'
  import { parseTsColumnFromSql } from '@/views/dashboard/logs/query/until'
  import { COUNT_BUCKET_LIMIT, countBucketSeconds } from '@/utils/chart-time-buckets'
  import { freezeUnixTimeRange, unixRangeToIsoSqlLiterals, type FrozenUnixRange } from '@/utils/log-keyset-window'
  import countPoints from './count-points'

  interface Props {
    queryState: QueryState
  }

  const props = defineProps<Props>()

  const emit = defineEmits<{ (e: 'timeRangeUpdate', range: [number, number]): void }>()

  const loading = ref(false)
  const result = shallowRef<{
    points: [number, number, number][]
    windowMs: [number, number]
    stepMs: number
  }>()
  const chartOptions = computed<EChartsOption>(() => {
    if (!result.value) return {}
    const { points, windowMs } = result.value
    return {
      animation: false,
      grid: { left: 8, right: 10, top: 10, bottom: 4, containLabel: true },
      tooltip: timeTooltip({ bar: true, timeDimension: 2 }),
      xAxis: timeAxis(...windowMs),
      yAxis: {
        type: 'value',
        axisLine: timeSeriesYAxisLine,
        axisTick: { show: false },
        splitLine: panelSplitLine,
        minInterval: 1,
        axisLabel: {
          ...panelAxisLabel,
          formatter: (value: number) => {
            if (value >= 1000000) {
              return `${value / 1000000}M`
            }
            if (value >= 1000) {
              return `${value / 1000}K`
            }
            return String(value)
          },
        },
      },
      series: [
        {
          name: 'Count',
          type: 'bar',
          data: points,
          barMaxWidth: 25,
          itemStyle: {
            color: '#bdc4cd',
          },
        },
      ],
    }
  })

  const container = ref<HTMLElement>()
  const { width } = useElementSize(container)

  // Capture the submitted filters and absolute bounds. A resize must not run
  // edits from the query builder or advance a relative time window.
  const prepareQuery = (range: FrozenUnixRange | null) => {
    const { table, sql, tsColumn, timeRangeValues, database } = props.queryState
    // Prefer the column the SQL filters on; schema TIMESTAMP can differ (e.g. ts vs timestamp).
    const timeColumn = parseTsColumnFromSql(sql) || tsColumn?.name
    if (!table || !sql || !timeColumn) {
      return undefined
    }

    // Extract WHERE clause from the original SQL
    const [startTs, endTs] = range ? unixRangeToIsoSqlLiterals(range) : timeRangeValues
    const currentSql = replaceTimePlaceholders(sql, [startTs, endTs])
    const whereMatch = currentSql.match(/WHERE\s+([\s\S]+?)(?:\s+ORDER\s+BY|\s+LIMIT\s+|\s*$)/i)

    const whereClause = whereMatch ? `WHERE ${whereMatch[1]}` : ''

    const tableName = getTableRefForSql({ table, database })

    return (stepSeconds: number) => `SELECT
            date_bin('${stepSeconds} seconds', "${timeColumn}") AS time_bucket,
            COUNT(*) AS event_count,
            MIN("${timeColumn}") AS first_event
        FROM ${tableName}
        ${whereClause}
        GROUP BY time_bucket
        ORDER BY time_bucket DESC
        LIMIT ${COUNT_BUCKET_LIMIT}`
  }

  interface CountRequest {
    range: FrozenUnixRange | null
    sql: (step: number) => string
    step: number
  }
  let activeQuery: CountRequest | undefined

  async function fetchCounts(request: CountRequest) {
    activeQuery = request
    const { range, step, sql } = request
    const stepMs = step * 1000
    loading.value = true
    try {
      const response = await editorAPI.runSQL(sql(step))
      if (request !== activeQuery) return
      const records = response.output?.[0]?.records
      if (!records?.rows.length) {
        result.value = undefined
        return
      }

      const points = countPoints(records.rows, records.schema?.column_schemas, stepMs, range)
      result.value = {
        points,
        stepMs,
        windowMs:
          range && range[1] > range[0]
            ? [range[0] * 1000, range[1] * 1000]
            : [points[0][0], points[points.length - 1][0] + stepMs],
      }
    } catch (error) {
      if (request !== activeQuery) return
      result.value = undefined
      console.error('Failed to fetch count data:', error)
    } finally {
      if (request === activeQuery) loading.value = false
    }
  }

  function countQuery() {
    const range = props.queryState.frozenUnixRange ?? freezeUnixTimeRange(props.queryState)
    const sql = prepareQuery(range)
    if (!sql) {
      activeQuery = undefined
      loading.value = false
      result.value = undefined
      return
    }
    fetchCounts({ range, sql, step: countBucketSeconds(range, container.value?.clientWidth ?? 0) })
  }

  watchDebounced(
    width,
    () => {
      if (!activeQuery || !container.value?.clientWidth) return
      const step = countBucketSeconds(activeQuery.range, container.value.clientWidth)
      if (step !== activeQuery.step) fetchCounts({ ...activeQuery, step })
    },
    { debounce: 250 }
  )

  // Parent owns when to fetch (Run / expand / time-range). Do not auto-query on
  // mount — traces mounts this only after sql is set, and also calls
  // executeCountQuery, which would duplicate the date_bin request on refresh.
  defineExpose({
    executeCountQuery: countQuery,
  })
</script>

<style scoped>
  .count-chart {
    position: relative;
  }
  .count-placeholder {
    display: grid;
    height: 120px;
    place-items: center;
  }
</style>
