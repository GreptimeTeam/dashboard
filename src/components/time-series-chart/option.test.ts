import { describe, expect, it, vi } from 'vitest'
import * as echarts from 'echarts'
import { categoryTimeAxis, fitTimeSeriesLayout, timeAxis, timeTooltip, tooltipTime } from './option'
import {
  attachTimeInteraction,
  buildPanPreviewCategoryLabels,
  computePanRange,
  getGridRect,
  readAxisWindowMs,
  resolveZoomRangeMs,
} from '../raw-chart/time-interaction'

const start = 1767225600000
const end = start + 780000
const origin = { fromMs: start, toMs: end }

describe('time series layout and interaction', () => {
  it('uses the rendered range after a refresh and does not limit a pan to the previous window', () => {
    const chart = echarts.init(null, null, { ssr: true, renderer: 'svg', width: 800, height: 200 })
    try {
      chart.setOption({ xAxis: timeAxis(start, end), yAxis: {}, series: [] })
      expect(readAxisWindowMs(chart)).toEqual(origin)
      chart.setOption({ xAxis: timeAxis(start + 600000, end + 600000) })
      const current = readAxisWindowMs(chart)
      expect(current).toEqual({ fromMs: start + 600000, toMs: end + 600000 })
      expect(computePanRange(current.fromMs, current.toMs, 1600, 800)).toEqual({
        fromMs: start - 960000,
        toMs: end - 960000,
      })
    } finally {
      chart.dispose()
    }
  })

  it('clamps both ends of selection to exact timestamps even with fractional grid dimensions', () => {
    const x = 13.754
    const w = 990.65234375
    expect(resolveZoomRangeMs(x + w / 2, 1200, x, w, origin)).toEqual({ fromMs: start + 390000, toMs: end })
    expect(resolveZoomRangeMs(x + w / 2, -30, x, w, origin)).toEqual({ fromMs: start, toMs: start + 390000 })
  })

  it('keeps heatmap ticks on the same bands for non-integral intervals', () => {
    const bands = Array.from({ length: 27 }, (_, i) => start + i * 30000)
    const axis = categoryTimeAxis(bands, start, end, 280)
    const preview = buildPanPreviewCategoryLabels(bands, { min: 0, max: 26 }, axis.rawChartTimeTicks)
    expect(bands.map((_, i) => i).filter(axis.axisLabel.interval)).toEqual([0, 10, 20])
    bands.forEach((ms, i) => {
      expect(preview.interval(i)).toBe(axis.axisLabel.interval(i))
      expect(preview.formatter(ms, i)).toBe(axis.axisLabel.formatter(ms, i))
    })
  })

  it('recalculates tick density on resize and distinguishes sub-minute labels', () => {
    const chart = echarts.init(null, null, { ssr: true, renderer: 'svg', width: 1000, height: 200 })
    const options = { xAxis: timeAxis(start, start + 60000), yAxis: {}, series: [] }
    const ticks = () => (chart.getOption().xAxis as (typeof options.xAxis)[])[0].axisLabel
    try {
      chart.setOption(options)
      fitTimeSeriesLayout(chart, options)
      const wide = ticks()
      expect(new Set(wide.customValues.map(wide.formatter)).size).toBe(wide.customValues.length)
      chart.resize({ width: 230, height: 200 })
      fitTimeSeriesLayout(chart, options)
      expect(ticks().customValues.length).toBeLessThan(wide.customValues.length)
    } finally {
      chart.dispose()
    }
  })

  it('displays the original count timestamp instead of the bar center', () => {
    const format = timeTooltip({ bar: true, timeDimension: 2 }).formatter
    const html = format([{ value: [start + 30000, 4, start], encode: { x: [0], y: [1] } }])
    expect(html).toContain(tooltipTime(start))
    expect(html).not.toContain(tooltipTime(start + 30000))
  })

  it('uses SQL encode dimensions, escapes names, preserves zero and skips missing values', () => {
    const format = timeTooltip().formatter
    const html = format([
      { seriesName: '<info> &', value: ['a', 0, start + 5123], encode: { x: [2], y: [1] } },
      { seriesName: 'empty', value: [start, null] },
    ])
    expect(html).toContain(tooltipTime(start + 5123))
    expect(html).toContain('&lt;info&gt; &amp;: 0')
    expect(html).not.toContain('empty')
    expect(format([{ value: [start, NaN] }])).toBe('')
  })
})

describe('released pan', () => {
  it.each(['line', 'heatmap'])('keeps the %s preview through release and refetch', (kind) => {
    const dom = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }) })
    const doc = new EventTarget()
    vi.stubGlobal('document', doc)
    vi.stubGlobal('window', new EventTarget())
    let frame: FrameRequestCallback
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      frame = fn
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const options = (from: number) => {
      const bands = Array.from({ length: 27 }, (_, i) => from + i * 30000)
      return { xAxis: kind === 'line' ? timeAxis(from, from + 780000) : categoryTimeAxis(bands, from, from + 780000) }
    }
    const original = options(start)
    let axis = original.xAxis
    const chart = {
      getDom: () => dom,
      getModel: () => ({
        getComponent: () => ({ coordinateSystem: { getRect: () => ({ x: 0, y: 0, width: 780, height: 150 }) } }),
      }),
      getOption: () => ({ xAxis: [axis] }),
      dispatchAction: vi.fn(),
      setOption: (patch: typeof original) => {
        axis = { ...axis, ...patch.xAxis } as typeof axis
      },
    } as unknown as echarts.ECharts
    const layout = fitTimeSeriesLayout(chart, original)
    const labels = () => {
      if (axis.type === 'time') return axis.axisLabel.customValues
      const { data, axisLabel } = axis
      return data.map((v, i) => axisLabel.formatter(v, i))
    }
    const commitPan = vi.fn()
    const restoreOptions = vi.fn()
    const onTimeRangeMs = vi.fn()
    const events = attachTimeInteraction(chart, { commitPan, restoreOptions, onTimeRangeMs })
    const pointer = (type: string, x: number) =>
      Object.assign(new Event(type), { clientX: x, button: 0, pointerId: 1 }) as PointerEvent
    try {
      events.onAxisPointerDown(pointer('pointerdown', 300))
      doc.dispatchEvent(pointer('pointermove', -3))
      frame(1)
      const preview = labels()
      doc.dispatchEvent(pointer('pointerup', -3))
      expect(restoreOptions).not.toHaveBeenCalled()
      expect(commitPan).toHaveBeenCalledOnce()
      expect(onTimeRangeMs).toHaveBeenCalledWith({ fromMs: start + 303000, toMs: end + 303000 })
      expect(labels()).toEqual(preview)
      const fresh = options(start + 303000)
      axis = fresh.xAxis
      fitTimeSeriesLayout(chart, fresh, { ...layout, startMs: start + 303000 })
      expect(labels()).toEqual(preview)
      events.onAxisPointerDown(pointer('pointerdown', 300))
      doc.dispatchEvent(pointer('pointermove', 440))
      frame(2)
      doc.dispatchEvent(pointer('pointercancel', 440))
      expect(restoreOptions).toHaveBeenCalledOnce()
      expect(onTimeRangeMs).toHaveBeenCalledOnce()
    } finally {
      events.destroy()
      vi.unstubAllGlobals()
    }
  })
})

describe('pan and zoom boundaries', () => {
  it('restores a zero-ms pan before the first frame and measures zoom travel outside the plot', () => {
    const dom = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }) })
    const doc = new EventTarget()
    vi.stubGlobal('document', doc)
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const rect = { x: 40, y: 0, width: 800, height: 120 }
    const axis = timeAxis(start, start + 200)
    const chart = {
      getDom: () => dom,
      getModel: () => ({ getComponent: () => ({ coordinateSystem: { getRect: () => rect } }) }),
      getOption: () => ({ xAxis: [axis] }),
      setOption: vi.fn(),
      dispatchAction: vi.fn(),
    } as unknown as echarts.ECharts
    const handlers = { commitPan: vi.fn(), restoreOptions: vi.fn(), onTimeRangeMs: vi.fn() }
    const events = attachTimeInteraction(chart, handlers)
    const pointer = (type: string, x: number) =>
      Object.assign(new Event(type), { clientX: x, clientY: 50, button: 0, pointerId: 1 }) as PointerEvent
    try {
      events.onAxisPointerDown(pointer('pointerdown', 200))
      doc.dispatchEvent(pointer('pointermove', 201))
      doc.dispatchEvent(pointer('pointerup', 201))
      expect(chart.setOption).toHaveBeenCalledWith(
        expect.objectContaining({ grid: expect.objectContaining({ containLabel: false }) })
      )
      expect(handlers.restoreOptions).toHaveBeenCalledOnce()
      expect(handlers.commitPan).not.toHaveBeenCalled()
      const zoom = (from: number, to: number) => {
        dom.dispatchEvent(pointer('pointerdown', from))
        doc.dispatchEvent(pointer('pointerup', to))
      }
      axis.max = start + 80000
      zoom(42, 38)
      zoom(840, 1000)
      expect(handlers.onTimeRangeMs).not.toHaveBeenCalled()
      zoom(42, -158)
      zoom(838, 1038)
      expect(handlers.onTimeRangeMs.mock.calls).toEqual([
        [{ fromMs: start, toMs: start + 200 }],
        [{ fromMs: start + 79800, toMs: start + 80000 }],
      ])
    } finally {
      events.destroy()
      vi.unstubAllGlobals()
    }
  })

  it.each(['bar', 'heatmap'])('refits a released %s window before new options arrive', (kind) => {
    const chart = echarts.init(null, null, { ssr: true, renderer: 'svg', width: 900, height: 320 })
    const bands = Array.from({ length: 21 }, (_, i) => start + i * 30000)
    const base = { fromMs: start, toMs: start + 600000 }
    const range = { fromMs: start - 73200, toMs: start + 526800 }
    const options: echarts.EChartsOption = {
      animation: false,
      grid: { left: 30, right: 12, top: 10, bottom: 10, containLabel: true },
      xAxis: kind === 'bar' ? timeAxis(base.fromMs, base.toMs) : categoryTimeAxis(bands, base.fromMs, base.toMs),
      yAxis: { type: 'value' },
      series: kind === 'bar' ? [{ type: 'bar', data: bands.map((t) => [t, 5]) }] : [],
    }
    const barWidth = kind === 'bar' ? 15000 : undefined
    try {
      chart.setOption(options)
      const before = fitTimeSeriesLayout(chart, options, undefined, barWidth)
      const old = chart.getOption()
      chart.resize({ width: 400, height: 150 })
      chart.setOption(options, { notMerge: true })
      const after = fitTimeSeriesLayout(chart, options, before, barWidth, range)
      const resized = chart.getOption()
      expect(after).toEqual({ startMs: range.fromMs, spanMs: 600000, phaseMs: start })
      expect(readAxisWindowMs(chart)).toEqual(range)
      const rect = getGridRect(chart)
      const expected = timeAxis(range.fromMs, range.toMs, rect.width, start)
      if (kind === 'bar') {
        expect(resized.xAxis[0]).toMatchObject({
          interval: expected.interval,
          axisLabel: { customValues: expected.axisLabel.customValues },
        })
        expect(resized.xAxis[0].interval).toBeGreaterThan(old.xAxis[0].interval)
        expect(resized.series[0].barWidth).toBeCloseTo(rect.width / 40)
        expect(resized.yAxis[0].splitNumber).toBeLessThan(old.yAxis[0].splitNumber)
      } else {
        expect(resized.xAxis[0]).toMatchObject({
          min: -2,
          max: 18,
          rawChartTimeTicks: { startMs: start, intervalMs: expected.interval, phaseMs: start },
        })
        expect(resized.xAxis[0].rawChartTimeTicks.intervalMs).toBeGreaterThan(old.xAxis[0].rawChartTimeTicks.intervalMs)
      }
    } finally {
      chart.dispose()
    }
  })
})
