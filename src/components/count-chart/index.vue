<template lang="pug">
TimeSeriesChart(
  height="120px"
  :options="chartOptions"
  :interaction="!!data.length"
  @time-range-change="emit('timeRangeUpdate', $event)"
)
</template>

<script setup name="CountChart" lang="ts">
  import { computed, shallowRef } from 'vue'
  import TimeSeriesChart from '@/components/time-series-chart/index.vue'
  import { timeAxis, timeSeriesYAxisLine, timeTooltip } from '@/components/time-series-chart/option'
  import type { EChartsOption } from 'echarts'
  import { useI18n } from 'vue-i18n'
  import editorAPI from '@/api/editor'
  import type { QueryState } from '@/types/query'
  import { replaceTimePlaceholders, getTableRefForSql } from '@/utils/sql'
  import { parseTsColumnFromSql } from '@/views/dashboard/logs/query/until'
  import { freezeUnixTimeRange, unixRangeToIsoSqlLiterals } from '@/utils/log-keyset-window'
  import countPoints from './count-points'

  const { t } = useI18n()

  interface Props {
    queryState: QueryState
  }

  const props = defineProps<Props>()

  const emit = defineEmits<{ (e: 'timeRangeUpdate', range: [number, number]): void }>()

  const data = shallowRef<number[][]>([])
  const windowMs = shallowRef<[number, number]>()
  const chartOptions = computed<EChartsOption>(() => ({
    animation: false,
    grid: { left: 8, right: 10, top: 10, bottom: 4, containLabel: true },
    tooltip: timeTooltip({ bar: true }),
    xAxis: windowMs.value ? timeAxis(...windowMs.value) : { type: 'time', show: false },
    yAxis: {
      type: 'value',
      axisLine: timeSeriesYAxisLine,
      minInterval: 1,
      axisLabel: {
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
        data: data.value,
        barMaxWidth: 25,
        barWidth: '50%',
        itemStyle: {
          color: '#bdc4cd',
        },
      },
    ],
    graphic: {
      elements: [
        {
          type: 'text',
          left: 'center',
          top: 'middle',
          style: {
            text: data.value.length ? '' : t('common.noData'),
            fill: '#999',
            fontSize: 14,
            fontFamily: 'Geist Mono, ui-monospace, monospace',
          },
        },
      ],
    },
  }))

  const intervalSeconds = computed(() => {
    const { time, rangeTime } = props.queryState
    const rangeMinutes = rangeTime?.length === 2 ? (Number(rangeTime[1]) - Number(rangeTime[0])) / 60 : 0
    const minutes = time && time > 0 ? time : rangeMinutes
    if (minutes <= 60) return 60
    if (minutes <= 720) return 300
    if (minutes <= 1440) return 900
    return 3600
  })

  const countSql = (range: readonly [number, number] | null) => {
    const { table, sql, tsColumn, timeRangeValues, database } = props.queryState
    // Prefer the column the SQL filters on; schema TIMESTAMP can differ (e.g. ts vs timestamp).
    const timeColumn = parseTsColumnFromSql(sql) || tsColumn?.name
    if (!table || !sql || !timeColumn) {
      return ''
    }

    // Extract WHERE clause from the original SQL
    const [startTs, endTs] = range ? unixRangeToIsoSqlLiterals(range) : timeRangeValues
    const currentSql = replaceTimePlaceholders(sql, [startTs, endTs])
    const whereMatch = currentSql.match(/WHERE\s+([\s\S]+?)(?:\s+ORDER\s+BY|\s+LIMIT\s+|\s*$)/i)

    const whereClause = whereMatch ? `WHERE ${whereMatch[1]}` : ''

    const tableName = getTableRefForSql({ table, database })

    return `SELECT
            date_bin('${intervalSeconds.value} seconds', "${timeColumn}") AS time_bucket,
            COUNT(*) AS event_count,
            MIN("${timeColumn}") AS first_event
        FROM ${tableName}
        ${whereClause}
        GROUP BY time_bucket
        ORDER BY time_bucket DESC
        LIMIT 200`
  }

  let version = 0
  async function countQuery() {
    version += 1
    const request = version
    const range = props.queryState.frozenUnixRange ?? freezeUnixTimeRange(props.queryState)
    const sql = countSql(range)
    const stepMs = intervalSeconds.value * 1000
    if (!sql) {
      windowMs.value = undefined
      data.value = []
      return
    }

    try {
      const result = await editorAPI.runSQL(sql)
      if (request !== version) return
      windowMs.value = undefined
      if (result.output?.[0]?.records) {
        const { rows, schema } = result.output[0].records

        const points = countPoints(rows, schema?.column_schemas, range?.[0])
        data.value = points

        if (rows.length) {
          windowMs.value =
            range && range[1] > range[0]
              ? [range[0] * 1000, range[1] * 1000]
              : [points[0][0], points[points.length - 1][0] + stepMs]
        }
      } else data.value = []
    } catch (error) {
      if (request !== version) return
      windowMs.value = undefined
      console.error('Failed to fetch count data:', error)
      data.value = []
    }
  }

  // Expose method to trigger count query
  function executeCountQuery() {
    countQuery()
  }

  // Parent owns when to fetch (Run / expand / time-range). Do not auto-query on
  // mount — traces mounts this only after sql is set, and also calls
  // executeCountQuery, which would duplicate the date_bin request on refresh.
  defineExpose({
    executeCountQuery,
  })
</script>

<style scoped lang="less"></style>
