import { describe, expect, it } from 'vitest'
import formatTimeAxisLabel, {
  SPARKLINE_AXIS_PLOT_WIDTH_PX,
  calculateTimeAxisTicks,
  calculateYAxisSplitNumber,
  generateAlignedTimeAxisTicks,
  generateTimeAxisTicks,
  mapTimeTicksToCategoryIndexes,
  pickTimeAxisIntervalMs,
} from './chart-time-axis'
import { setDashboardTimezone } from './timezone'

describe('chart-time-axis', () => {
  it('picks 5m ticks for 30m range on sparkline width (Grafana-like density)', () => {
    const rangeMs = 30 * 60 * 1000
    const intervalMs = pickTimeAxisIntervalMs(rangeMs, SPARKLINE_AXIS_PLOT_WIDTH_PX)
    expect(intervalMs).toBe(5 * 60 * 1000)
  })

  it('places denser x ticks when plot is wider (main chart)', () => {
    const rangeMs = 30 * 60 * 1000
    const catalog = pickTimeAxisIntervalMs(rangeMs, SPARKLINE_AXIS_PLOT_WIDTH_PX)
    const main = pickTimeAxisIntervalMs(rangeMs, 960)
    expect(main).toBeLessThanOrEqual(catalog)
  })

  it('places the first tick at the axis start and omits the clipped end tick', () => {
    const start = new Date(2026, 0, 1, 10, 2, 0).getTime()
    const end = start + 30 * 60 * 1000
    const ticks = generateTimeAxisTicks(start, end, 5 * 60 * 1000)
    expect(ticks[0]).toBe(start)
    expect(ticks).toHaveLength(6)
    expect(ticks[ticks.length - 1]).toBe(start + 25 * 60 * 1000)
    expect(ticks.every((t, i) => i === 0 || t - ticks[i - 1] === 5 * 60 * 1000)).toBe(true)
  })

  it('extends ticks on a fixed phase so pan fills new edges without jumping labels', () => {
    const phase = 1_000_000
    const interval = 100_000
    const origin = generateAlignedTimeAxisTicks(phase, phase + 600_000, interval, phase)
    const panned = generateAlignedTimeAxisTicks(phase - 300_000, phase + 300_000, interval, phase)

    expect(origin[0]).toBe(phase)
    expect(panned.filter((tick) => origin.includes(tick))).toEqual(
      origin.filter((tick) => tick >= phase - 300_000 && tick < phase + 300_000)
    )
    expect(panned[0]).toBe(phase - 300_000)
    expect(panned).toContain(phase - 200_000)
  })

  it('formats 30m / 5m ticks as HH:mm', () => {
    const ts = new Date(2026, 0, 1, 10, 15, 0).getTime()
    expect(formatTimeAxisLabel(ts, 30 * 60 * 1000, 5 * 60 * 1000)).toBe('10:15')
  })

  it('formats sub-minute ticks as HH:mm:ss', () => {
    const ts = new Date(2026, 0, 1, 10, 15, 30).getTime()
    expect(formatTimeAxisLabel(ts, 5 * 60 * 1000, 30 * 1000)).toBe('10:15:30')
  })

  it('formats labels in the dashboard timezone when one is set', () => {
    const ts = Date.UTC(2026, 0, 1, 2, 15, 0)
    try {
      setDashboardTimezone('+08:00')
      expect(formatTimeAxisLabel(ts, 30 * 60 * 1000, 5 * 60 * 1000)).toBe('10:15')
      setDashboardTimezone('-05:30')
      expect(formatTimeAxisLabel(ts, 30 * 60 * 1000, 5 * 60 * 1000)).toBe('20:45')
      setDashboardTimezone('America/New_York')
      expect(formatTimeAxisLabel(ts, 30 * 60 * 1000, 5 * 60 * 1000)).toBe('21:15')
    } finally {
      setDashboardTimezone('')
    }
  })

  it('returns tick set for sparkline option wiring', () => {
    const start = new Date(2026, 0, 1, 10, 0, 0).getTime()
    const end = start + 30 * 60 * 1000
    const { intervalMs, ticks } = calculateTimeAxisTicks(start, end)
    expect(intervalMs).toBe(5 * 60 * 1000)
    expect(ticks.length).toBeGreaterThanOrEqual(5)
    expect(ticks.length).toBeLessThanOrEqual(7)
  })

  it('derives denser y splitNumber for taller main chart', () => {
    expect(calculateYAxisSplitNumber(168)).toBeLessThan(calculateYAxisSplitNumber(280))
    expect(calculateYAxisSplitNumber(280)).toBeGreaterThanOrEqual(5)
    expect(calculateYAxisSplitNumber(280)).toBeLessThanOrEqual(10)
  })

  it('keeps the final interior tick and maps it to its sample time', () => {
    const ticks = generateTimeAxisTicks(0, 780000, 300000)
    expect(ticks).toEqual([0, 300000, 600000])
    expect([...mapTimeTicksToCategoryIndexes(ticks, 0, 30000).keys()]).toEqual([0, 10, 20])
  })

  it('keeps the first tick per band, including before the original window', () => {
    expect([...mapTimeTicksToCategoryIndexes([-30, 0, 10, 30], 0, 30)]).toEqual([
      [-1, -30],
      [0, 0],
      [1, 30],
    ])
  })
})
