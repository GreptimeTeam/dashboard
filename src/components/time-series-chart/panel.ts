import type { EChartsOption } from 'echarts'
import { calculateYAxisSplitNumber, CATALOG_Y_AXIS_SPLIT_NUMBER } from '@/utils/chart-time-axis'
import { timeAxis, timeSeriesYAxisLine, timeTooltip } from './option'

export const panelGrid = { left: 4, right: 8, top: 6, bottom: 2, containLabel: true }
export const panelAxisLabel = { fontSize: 10, color: 'rgba(71, 52, 96, 0.45)' }
export const panelSplitLine = { show: true, lineStyle: { color: 'rgba(71, 52, 96, 0.06)' } }

export interface PanelChartAxisOptions {
  /** Plot width for x-axis tick density (Grafana: derived from panel CSS width). */
  plotWidthPx?: number
  /** Plot height for y-axis split density (main chart); catalog omits → fixed splitNumber. */
  plotHeightPx?: number
  /** Query window [startSec, endSec] — axis spans this even if samples start later. */
  timeRange?: [number, number]
  /** Pin Y extent so sibling cards share a scale. Omitted charts keep their own auto range. */
  yMin?: number
  yMax?: number
}

export function panelTimeWindow(points: Array<[number, number | null]>, range?: [number, number]) {
  const startMs = (range?.[0] ?? points[0]?.[0] ?? 0) * 1000
  const endMs = (range?.[1] ?? points[points.length - 1]?.[0] ?? 0) * 1000
  return { startMs, endMs }
}

export function panelAxes(
  { startMs, endMs }: ReturnType<typeof panelTimeWindow>,
  { plotWidthPx, plotHeightPx, yMin, yMax }: PanelChartAxisOptions,
  seriesStyle: { formatValue: (value: number) => string; bar?: boolean; hideName?: boolean }
): EChartsOption {
  return {
    animation: false,
    grid: { ...panelGrid },
    tooltip: timeTooltip(seriesStyle),
    xAxis: timeAxis(startMs, endMs, plotWidthPx),
    yAxis: {
      type: 'value',
      show: true,
      scale: !seriesStyle.bar && yMin == null && yMax == null,
      min: yMin ?? (seriesStyle.bar ? 0 : undefined),
      max: yMax,
      splitNumber: plotHeightPx != null ? calculateYAxisSplitNumber(plotHeightPx) : CATALOG_Y_AXIS_SPLIT_NUMBER,
      axisLine: timeSeriesYAxisLine,
      axisTick: { show: false },
      axisLabel: { ...panelAxisLabel, formatter: (value: number) => seriesStyle.formatValue(Number(value)) },
      splitLine: panelSplitLine,
    },
  }
}
