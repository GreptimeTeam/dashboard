import * as echarts from 'echarts'
import { expect, it } from 'vitest'
import countPoints from '@/components/count-chart/count-points'
import { buildBarSparklineOption } from '@/observability/metrics/prom-chart'
import { getGridRect } from '../raw-chart/time-interaction'
import { timeAxis, fitTimeSeriesLayout } from './option'
import './bar-clip'

it('clips Rate bars to the plot while panning across either edge and resizing', () => {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 745, height: 160 })
  const t = 1767225600
  const points = Array.from({ length: 5 }, (_, i): [number, number] => [t + i * 60, 22])
  try {
    chart.setOption(buildBarSparklineOption(points, { timeRange: [t, t + 180], plotWidthPx: 745 }))
    const check = () => {
      const rect = getGridRect(chart)
      const bars = chart
        .getZr()
        .storage.getDisplayList(true)
        .filter((el) => el.type === 'rect' && el.style.fill === '#bdc4cd')
      expect(bars.length).toBeGreaterThan(1)
      bars.forEach((bar) =>
        expect(bar.__clipPaths?.[0]?.getBoundingRect()).toMatchObject({
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        })
      )
    }
    check()
    chart.setOption({ xAxis: { min: (t + 5) * 1000, max: (t + 185) * 1000 } })
    check()
    chart.setOption({ xAxis: { min: (t - 5) * 1000, max: (t + 175) * 1000 } })
    check()
    chart.resize({ width: 340, height: 160 })
    check()
  } finally {
    chart.dispose()
  }
})

it('keeps the Y axis on the left plot edge between time ticks', () => {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 745, height: 160 })
  const t = 1767225600
  try {
    chart.setOption(
      buildBarSparklineOption(
        [
          [t, 0.01],
          [t + 60, 0.005],
        ],
        { timeRange: [t, t + 180], plotWidthPx: 745 }
      )
    )
    chart.setOption({ xAxis: { min: (t + 5) * 1000, max: (t + 185) * 1000 } })
    const rect = getGridRect(chart)
    const lines = chart.getZr().storage.getDisplayList(true)
    const leftEdge = lines.some((line) => {
      if (!(line instanceof echarts.graphic.Line)) return false
      const { x1, y1, x2, y2 } = line.shape
      const [left, top] = line.transformCoordToGlobal(x1, y1)
      const [right, bottom] = line.transformCoordToGlobal(x2, y2)
      return (
        Math.abs(left - rect.x) < 1 &&
        Math.abs(right - rect.x) < 1 &&
        Math.abs(Math.abs(bottom - top) - rect.height) < 1
      )
    })
    expect(leftEdge).toBe(true)
  } finally {
    chart.dispose()
  }
})

it('leaves a full tick gap after the Y axis on an unpanned bar chart', () => {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 740, height: 160 })
  const t = 1767225600
  try {
    const points = Array.from({ length: 21 }, (_, i): [number, number] => [t + i * 30, 0])
    chart.setOption(buildBarSparklineOption(points, { timeRange: [t, t + 600], plotWidthPx: 740 }))
    const rect = getGridRect(chart)
    const interval = Number((chart.getOption().xAxis as { interval: number }[])[0].interval)
    const next = chart.convertToPixel({ xAxisIndex: 0 }, t * 1000 + interval)
    const verticals = chart
      .getZr()
      .storage.getDisplayList(true)
      .flatMap((line) => {
        if (!(line instanceof echarts.graphic.Line)) return []
        const { x1, y1, x2, y2 } = line.shape
        const [x, y] = line.transformCoordToGlobal(x1, y1)
        const [xEnd, yEnd] = line.transformCoordToGlobal(x2, y2)
        return Math.abs(x - xEnd) < 1 && Math.abs(y - yEnd) > rect.height - 1 && x > rect.x + 1 ? [x] : []
      })
    expect(Math.abs(Math.min(...verticals) - next)).toBeLessThan(1)
  } finally {
    chart.dispose()
  }
})

it('keeps one-minute count bars equally wide across 30-minute pans, partial bins and sparse results', () => {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 960, height: 120 })
  const minute = 60000
  const start = 1767225600000
  const render = (offset: number, samples: number[], firstEvent?: number) => {
    const axis = timeAxis(start + offset, start + offset + 30 * minute)
    const options: echarts.EChartsOption = {
      animation: false,
      grid: { left: 8, right: 10, top: 10, bottom: 4, containLabel: true },
      xAxis: axis,
      yAxis: { type: 'value' },
      series: [
        {
          type: 'bar',
          name: 'Count',
          barMaxWidth: 25,
          itemStyle: { color: '#bdc4cd' },
          data: countPoints(
            samples.map((ms, i) => [start + ms, 10, start + (i === 0 ? firstEvent ?? ms : ms)]).reverse(),
            [{ data_type: 'TimestampMillisecond' }],
            minute,
            [axis.min / 1000, axis.max / 1000]
          ),
        },
      ],
    }
    chart.setOption(options, { notMerge: true })
    fitTimeSeriesLayout(chart, options, undefined, minute / 2)
    const bars = chart
      .getZr()
      .storage.getDisplayList(true)
      .filter((el) => el.type === 'rect' && el.style.fill === '#bdc4cd')
    expect(bars).toHaveLength(samples.length)
    const bounds = bars.map((bar) => bar.getBoundingRect()).sort((a, b) => a.x - b.x)
    bounds.slice(1).forEach((bar, i) => expect(bar.x).toBeGreaterThanOrEqual(bounds[i].x + bounds[i].width - 1e-6))
    return bounds[bounds.length - 1].width
  }
  try {
    const width = render(0, [minute, 2 * minute, 3 * minute])
    expect(width).toBeCloseTo(getGridRect(chart).width / 60)
    expect(render(-5000, [-minute, 0, minute, 2 * minute], -1000)).toBe(width)
    expect(render(-70000, [minute, 5 * minute])).toBe(width)
    expect(render(-80000, [minute])).toBe(width)
    chart.resize({ width: 480, height: 120 })
    expect(render(0, [minute, 2 * minute])).toBeLessThan(width)
    chart.resize({ width: 2000, height: 120 })
    expect(render(0, [minute, 2 * minute])).toBe(25)
  } finally {
    chart.dispose()
  }
})
