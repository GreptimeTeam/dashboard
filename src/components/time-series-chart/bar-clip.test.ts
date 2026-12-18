import * as echarts from 'echarts'
import { expect, it } from 'vitest'
import { buildBarSparklineOption } from '@/observability/metrics/prom-chart'
import { getGridRect } from '../raw-chart/time-interaction'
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
