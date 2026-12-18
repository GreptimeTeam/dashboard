import { describe, expect, it, vi } from 'vitest'
import * as echarts from 'echarts'
import { categoryTimeAxis, fitTimeSeriesLayout, timeAxis, timeTooltip, tooltipTime } from './option'
import {
  attachTimeInteraction,
  buildPanPreviewCategoryLabels,
  computePanRange,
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
