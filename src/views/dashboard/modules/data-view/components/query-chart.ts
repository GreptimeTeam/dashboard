import type { EChartsOption, SeriesOption } from 'echarts'
import type { ChartFormType, SchemaType } from '@/store/modules/code-run/types'
import { fillPromPoints, type PromRange } from '@/utils/promql-range'
import { convertTimestampToMilliseconds } from '@/utils/date-time'
import { panelAxisLabel, panelSplitLine } from '@/components/time-series-chart/panel'
import {
  timeSeriesLegend,
  scatterMarker,
  lineMarkers,
  timeAxis,
  timeSeriesYAxisLine,
  timeTooltip,
} from '@/components/time-series-chart/option'
import chartTheme from '@/components/chart/chartTheme.json'

type Point = [number, number | null]
interface QuerySeries {
  name: string
  data: Point[]
  valid: number
}

function finiteNumber(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'bigint' && !(typeof value === 'string' && value.trim()))
    return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function timeMs(value: unknown, type: string) {
  const n = finiteNumber(value)
  if (n == null) return null
  if (type === 'Date') return n * 86400000
  if (type === 'DateTime') return n
  return convertTimestampToMilliseconds(n, type)
}

// SQL JSON cells may have no Object prototype. ECharts recursively clones
// options, so only pass primitive coordinates and labels, never whole rows.
export function querySeries(
  records: { schema: { column_schemas: SchemaType[] }; rows: unknown[][] },
  form: ChartFormType
) {
  const columns = records.schema.column_schemas
  const index = (name: string) => columns.findIndex((c) => c.name === name)
  const x = index(form.xAxisType?.name)
  const ys = form.selectedYTypes.map(index).filter((i) => i >= 0)
  if (x < 0 || !ys.length) return []
  const groups = ys.length === 1 ? form.groupBySelectedTypes.map(index).filter((i) => i >= 0) : []
  const series = new Map<string, QuerySeries>()
  records.rows.forEach((row) => {
    const ms = timeMs(row[x], columns[x].data_type)
    if (ms == null || !Number.isFinite(ms) || Math.abs(ms) > 8640000000000000) return
    const labels = groups.map((i) => {
      const v = row[i]
      return v == null || typeof v === 'object' ? null : String(v)
    })
    ys.forEach((y) => {
      const key = groups.length ? JSON.stringify(labels) : columns[y].name
      let item = series.get(key)
      if (!item) {
        const name = groups.length ? labels.map((s) => s ?? 'NULL').join(', ') : columns[y].name
        item = { name, data: [], valid: 0 }
        series.set(key, item)
      }
      const value = finiteNumber(row[y])
      if (value != null) item.valid += 1
      item.data.push([ms, value])
    })
  })
  return Array.from(series.values()).filter((item) => item.valid > 0)
}

export function queryChartOption(items: QuerySeries[], type: string, range?: PromRange): EChartsOption {
  let min = Infinity
  let max = -Infinity
  const names = items.map((item) => item.name)
  const series = items.map(({ data: samples }, i): SeriesOption => {
    // Internal names keep arbitrary SQL labels out of ECharts legend maps.
    const name = String(i)
    samples.sort((a, b) => a[0] - b[0])
    const data = range ? fillPromPoints(samples, range) : samples
    min = Math.min(min, data[0][0])
    max = Math.max(max, data[data.length - 1][0])
    if (type === 'bar') return { type: 'bar', name, data, barMaxWidth: 25 }
    if (type === 'scatter') return { type: 'scatter', name, data, ...scatterMarker }
    return {
      type: 'line',
      name,
      data,
      smooth: type === 'line(smooth)',
      ...lineMarkers(data),
      connectNulls: false,
    }
  })
  if (range && range.end > range.start) {
    min = range.start * 1000
    max = range.end * 1000
  }
  return {
    animation: false,
    color: chartTheme.color,
    legend: {
      ...timeSeriesLegend,
      type: 'scroll',
      bottom: 2,
      left: 12,
      right: 12,
      formatter: (id: string) => names[Number(id)],
      textStyle: { ...timeSeriesLegend.textStyle, width: 200, overflow: 'truncate' },
    },
    grid: { containLabel: true, left: 12, right: 12, top: 12, bottom: 38 },
    tooltip: timeTooltip({ bar: type === 'bar', names }),
    xAxis: max > min ? timeAxis(min, max) : { type: 'time' },
    yAxis: {
      type: 'value',
      axisLine: timeSeriesYAxisLine,
      axisTick: { show: false },
      axisLabel: panelAxisLabel,
      splitLine: panelSplitLine,
      scale: type !== 'bar',
    },
    series,
  }
}
