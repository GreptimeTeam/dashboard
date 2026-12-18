import type { EChartsOption } from 'echarts'
import { panelAxes, panelTimeWindow } from '@/components/time-series-chart/panel'
import { formatLogCountShort, logLevelColor } from './level-color'
import type { LogVolumeSeries } from './volume-series'
import { inferVolumeStepMs, volumeBarWidthPx } from './volume-step'

export default function buildLogVolumeBarsOption(
  seriesList: LogVolumeSeries[],
  options: {
    isDark: boolean
    timeRange?: [number, number]
    plotWidthPx?: number
    plotHeightPx?: number
    /** Defaults to level colors. Column breakdown passes a stable non-level palette. */
    colorFor?: (name: string, index: number) => string
  }
): EChartsOption {
  const first = seriesList[0]?.points ?? []
  const window = panelTimeWindow(first, options.timeRange)
  const spanMs = Math.max(0, window.endMs - window.startMs)
  const plotWidth = options.plotWidthPx && options.plotWidthPx > 0 ? options.plotWidthPx : 280
  const barWidth = volumeBarWidthPx(plotWidth, spanMs, inferVolumeStepMs(first))

  return {
    ...panelAxes(window, { ...options, plotWidthPx: plotWidth }, { bar: true, formatValue: formatLogCountShort }),
    series: seriesList.map((series, index) => ({
      type: 'bar' as const,
      name: series.name,
      stack: 'volume',
      barGap: '-100%',
      barMaxWidth: barWidth,
      barWidth,
      data: series.points.map(([unix, count]) => [unix * 1000, count]),
      itemStyle: {
        color: options.colorFor ? options.colorFor(series.name, index) : logLevelColor(series.name, options.isDark),
      },
    })),
  }
}
