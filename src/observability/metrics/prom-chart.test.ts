import { describe, expect, it } from 'vitest'
import { buildBarSparklineOption, buildMainTimeseriesOption, buildSparklineOption } from './prom-chart'

describe('metric panel defaults', () => {
  const points: Array<[number, number | null]> = [
    [20, 4],
    [30, null],
  ]
  const color = '#123456'

  it('keeps a sparse sparkline and a named main series on the same query window', () => {
    const timeRange: [number, number] = [10.125, 40.125]
    const mini = buildSparklineOption(points, { color, timeRange })
    const main = buildMainTimeseriesOption([{ points, color, name: 'cpu' }], { timeRange })
    ;[mini, main].forEach((option) => {
      expect(option.xAxis).toMatchObject({ min: 10125, max: 40125 })
      expect(option.yAxis).toMatchObject({ scale: true })
      expect(option.series).toMatchObject([
        {
          data: [
            [20000, 4],
            [30000, null],
          ],
          lineStyle: { color },
          connectNulls: false,
        },
      ])
    })
    expect(mini.series).toMatchObject([{ showSymbol: true, showAllSymbol: 'auto' }])
    expect(main.series).toMatchObject([{ name: 'cpu', showSymbol: false }])
  })

  it('uses a zero baseline for bars and respects explicit sibling scales', () => {
    expect(buildBarSparklineOption(points).yAxis).toMatchObject({ min: 0, scale: false })
    ;[buildSparklineOption, buildBarSparklineOption].forEach((build) => {
      const option = build(points, { yMin: -2, yMax: 8 })
      expect(option.yAxis).toMatchObject({ min: -2, max: 8, scale: false })
      expect(option.xAxis).toMatchObject({ min: 20000, max: 30000 })
    })
  })
})
