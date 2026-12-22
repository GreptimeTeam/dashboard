import type { ECharts, EChartsOption } from 'echarts'
import { formatInDashboardTz } from '@/utils/timezone'
import formatTimeAxisLabel, {
  calculateTimeAxisTicks,
  timeGridTicks,
  calculateYAxisSplitNumber,
  mapTimeTicksToCategoryIndexes,
} from '@/utils/chart-time-axis'
import {
  categoryPanAxis,
  getGridRect,
  type ChartTimeRangeMs,
  type RawChartCategoryTimeTicks,
} from '../raw-chart/time-interaction'

const labelStyle = { fontSize: 10, color: 'rgba(71,52,96,0.55)', hideOverlap: true, alignMinLabel: 'left' as const }
const splitLine = { show: true, lineStyle: { color: 'rgba(71,52,96,0.06)' } }
const axisLine = { show: true, lineStyle: { color: 'rgba(71,52,96,0.12)' } }

// Keep a fixed left edge even when the first time tick moves inside the plot.
export const timeSeriesYAxisLine = { ...axisLine, onZero: false }

export const timeSeriesLegend = {
  itemWidth: 14,
  itemHeight: 14,
  itemGap: 6,
  textStyle: { fontSize: 11, lineHeight: 14, color: 'rgba(71, 52, 96, 0.65)' },
}

export const scatterMarker = { symbol: 'circle', symbolSize: 4 }

export function timeAxis(startMs: number, endMs: number, width?: number, phaseMs = startMs) {
  const span = endMs - startMs
  const { intervalMs, ticks } = calculateTimeAxisTicks(startMs, endMs, width, phaseMs)
  return {
    type: 'time' as const,
    clipBarsToGrid: true,
    tickPhaseMs: phaseMs,
    min: startMs,
    max: endMs,
    interval: intervalMs,
    minInterval: intervalMs,
    maxInterval: intervalMs,
    axisLine,
    splitLine,
    axisTick: { show: false, customValues: timeGridTicks(ticks, startMs, intervalMs) },
    axisLabel: {
      ...labelStyle,
      showMinLabel: true,
      showMaxLabel: false,
      customValues: ticks,
      formatter: (value: number | string) => formatTimeAxisLabel(Number(value), span, intervalMs),
    },
  }
}

export function categoryTimeAxis(data: number[], startMs: number, endMs: number, width?: number, phaseMs = startMs) {
  const spanMs = endMs - startMs
  const { intervalMs, ticks } = calculateTimeAxisTicks(startMs, endMs, width, phaseMs)
  const labels = mapTimeTicksToCategoryIndexes(ticks, data[0], data[1] - data[0] || spanMs)
  const staticAxisLabel = {
    interval: (index: number) => labels.has(index),
    formatter: (_value: unknown, index: number) => {
      const timestamp = labels.get(index)
      return timestamp == null ? '' : formatTimeAxisLabel(timestamp, spanMs, intervalMs)
    },
  }
  return {
    type: 'category' as const,
    data,
    boundaryGap: true,
    axisLine,
    axisTick: { show: false },
    axisLabel: { ...labelStyle, ...staticAxisLabel, margin: 4 },
    splitLine: { ...splitLine, alignWithLabel: true, interval: staticAxisLabel.interval },
    rawChartTimeTicks: { startMs, phaseMs, spanMs, intervalMs } satisfies RawChartCategoryTimeTicks,
  }
}

// Measure after containLabel and the business legend have reserved their space.
// One partial update keeps series, selection and query state intact.
export function fitTimeSeriesLayout(
  chart: ECharts,
  options: EChartsOption,
  previous?: { phaseMs: number; spanMs: number; startMs: number },
  barWidthMs?: number,
  released?: ChartTimeRangeMs
) {
  const rect = getGridRect(chart)
  if (!rect) return undefined
  const axis = options.xAxis as {
    type?: string
    min?: number
    max?: number
    data?: number[]
    rawChartTimeTicks?: RawChartCategoryTimeTicks
  }
  const meta = axis?.rawChartTimeTicks
  const start = released?.fromMs ?? (meta ? meta.startMs ?? meta.phaseMs : axis?.min)
  const end = released?.toMs ?? (meta ? start + meta.spanMs : axis?.max)
  if (start == null || end == null || !(end > start)) return undefined
  const spanMs = end - start
  // A pan moves the viewport, not the absolute times of its grid lines.
  // A queued resize can run on unlock before timeRangeChange updates previous.startMs.
  const phaseMs = previous?.spanMs === spanMs && (released || previous.startMs === start) ? previous.phaseMs : start
  const layout: EChartsOption = {}
  if (meta && axis.data) {
    if (released) {
      const { intervalMs } = calculateTimeAxisTicks(start, end, rect.width, phaseMs)
      layout.xAxis = categoryPanAxis(axis.data, { ...meta, intervalMs, phaseMs }, released)
    } else {
      layout.xAxis = categoryTimeAxis(axis.data, start, end, rect.width, phaseMs)
    }
  } else {
    layout.xAxis = timeAxis(start, end, rect.width, phaseMs)
    layout.yAxis = { splitNumber: calculateYAxisSplitNumber(rect.height) }
  }
  // Percentage widths on a time axis follow the smallest sample gap. A partial
  // first bucket or missing samples must not change the width of every bar.
  if (barWidthMs && barWidthMs > 0) {
    layout.series = [{ type: 'bar', barWidth: Math.max(1, (rect.width * barWidthMs) / spanMs) }]
  }
  chart.setOption(layout)
  return { phaseMs, spanMs, startMs: start }
}

// A sample between two missing points has no line segment and needs a marker.
export function lineMarkers(data: [number, number | null][]) {
  const isolated = (index: number) => data[index - 1]?.[1] == null && data[index + 1]?.[1] == null
  const sparse = data.reduce((count, point) => count + Number(point[1] != null), 0) <= 20
  const hasIsolated = !sparse && data.some((point, index) => point[1] != null && isolated(index))
  return {
    symbol: 'circle',
    showSymbol: sparse || hasIsolated,
    symbolSize: hasIsolated ? (_: unknown, params: { dataIndex: number }) => Number(isolated(params.dataIndex)) * 4 : 4,
  }
}

export function tooltipTime(ms: number) {
  return formatInDashboardTz(ms, ms % 1000 ? 'YYYY-MM-DD HH:mm:ss.SSS' : 'YYYY-MM-DD HH:mm:ss')
}

export function escapeText(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

interface TooltipItem {
  value: unknown[]
  encode?: { x?: number[]; y?: number[] }
  seriesIndex: number
  seriesName?: string
  color?: string
}

export const tooltipStyle = {
  confine: true,
  appendToBody: true,
  borderWidth: 0,
  padding: [6, 8],
  textStyle: { fontSize: 11 },
  extraCssText:
    'max-width: min(560px, 80vw); max-height: 80vh; overflow: hidden; white-space: normal; overflow-wrap: anywhere;',
}

export function timeTooltip(
  options: {
    bar?: boolean
    timeDimension?: number
    names?: string[]
    hideName?: boolean
    descending?: boolean
    formatValue?: (value: number) => string
  } = {}
) {
  return {
    ...tooltipStyle,
    trigger: 'axis' as const,
    axisPointer: options.bar
      ? { type: 'shadow' as const }
      : { type: 'line' as const, lineStyle: { color: 'rgba(112,47,237,0.35)', type: 'dashed' as const } },
    formatter: (params: unknown) => {
      const items = (Array.isArray(params) ? params : [params]) as TooltipItem[]
      const rows = items.flatMap((item) => {
        const value = item?.value?.[item.encode?.y?.[0] ?? 1]
        const time = Number(item?.value?.[options.timeDimension ?? item.encode?.x?.[0] ?? 0])
        if (value == null || !Number.isFinite(Number(value)) || !Number.isFinite(time)) return []
        const name = options.hideName ? '' : options.names?.[item.seriesIndex] ?? item.seriesName ?? ''
        const color = typeof item.color === 'string' && /^[#\w(),. %+-]+$/.test(item.color) ? item.color : '#999'
        return [{ name, color, value: Number(value), time }]
      })
      if (!rows.length) return ''
      if (options.descending) rows.sort((a, b) => b.value - a.value)
      const lines = rows.slice(0, 20).map(({ name, color, value }) => {
        const formatted = options.formatValue?.(value) ?? String(value)
        return `<span style="color:${color}">●</span> ${name ? `${escapeText(name)}: ` : ''}${escapeText(formatted)}`
      })
      if (rows.length > 20) lines.push(`+ ${rows.length - 20} …`)
      return [tooltipTime(rows[0].time), ...lines].join('<br/>')
    },
  }
}
