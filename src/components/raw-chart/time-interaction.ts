import type { ECharts } from 'echarts'
import formatTimeAxisLabel, {
  generateAlignedTimeAxisTicks,
  timeGridTicks,
  mapTimeTicksToCategoryIndexes,
  pickTimeAxisIntervalMs,
  SPARKLINE_AXIS_PLOT_WIDTH_PX,
} from '../../utils/chart-time-axis'

/** Grafana ZoomPlugin `MIN_ZOOM_DIST` — ignore shorter pointer movements. */
export const GRAFANA_MIN_ZOOM_DIST_PX = 5

/** One CSS pixel distinguishes a pan from a stationary click. */
export const MIN_PAN_DIST_PX = 1

const ZOOM_SELECT_GRAPHIC_ID = 'raw-chart-zoom-select'

export type ChartTimeRangeMs = { fromMs: number; toMs: number }

export type PanPreviewTimeAxisOptions = {
  /** Plot width for tick density. */
  plotWidthPx?: number
  /**
   * Tick phase anchor (usually pan-start `fromMs`).
   * Keeps absolute tick times stable so labels slide with the axis instead of
   * regenerating values in place (Grafana x-axis drag).
   */
  phaseMs?: number
  /** Lock interval to the pre-pan axis when provided. */
  intervalMs?: number
}

/**
 * Pan-preview time axis: shift `min`/`max`, extend `customValues` on the origin phase grid.
 * Existing labels keep the same timestamps (horizontal slide); new edges get filled ticks.
 */
export function buildPanPreviewTimeAxis(fromMs: number, toMs: number, options: PanPreviewTimeAxisOptions = {}) {
  const plotWidthPx = options.plotWidthPx ?? SPARKLINE_AXIS_PLOT_WIDTH_PX
  const spanMs = Math.max(0, toMs - fromMs)
  const intervalMs = options.intervalMs ?? pickTimeAxisIntervalMs(spanMs, plotWidthPx)
  const phaseMs = options.phaseMs ?? fromMs
  const ticks = generateAlignedTimeAxisTicks(fromMs, toMs, intervalMs, phaseMs)
  return {
    min: fromMs,
    max: toMs,
    minInterval: intervalMs,
    maxInterval: intervalMs,
    interval: intervalMs,
    axisTick: {
      customValues: timeGridTicks(ticks, fromMs, intervalMs),
    },
    axisLabel: {
      customValues: ticks,
      formatter: (value: number | string) => formatTimeAxisLabel(Number(value), spanMs, intervalMs),
    },
    ticks,
    intervalMs,
    phaseMs,
  }
}

export function isModifierBlockedZoom(event: MouseEvent | PointerEvent | null | undefined): boolean {
  return Boolean(event && (event.ctrlKey || event.metaKey))
}

/** Expand range 2× around center (Grafana double-click zoom-out). */
export function computeZoomOutRange(fromMs: number, toMs: number): ChartTimeRangeMs {
  const span = Math.max(0, toMs - fromMs)
  const pad = span / 2
  return { fromMs: fromMs - pad, toMs: toMs + pad }
}

/**
 * Pan window so content follows the drag (Grafana x-axis drag).
 * Drag right (+dx) → earlier times.
 */
export function computePanRange(
  fromMs: number,
  toMs: number,
  dragDxPx: number,
  plotWidthPx: number
): ChartTimeRangeMs | null {
  if (!(plotWidthPx > 0) || dragDxPx === 0) {
    return null
  }
  const span = Math.max(0, toMs - fromMs)
  if (!(span > 0)) {
    return null
  }
  const shiftMs = Math.round(-(dragDxPx / plotWidthPx) * span)
  return { fromMs: fromMs + shiftMs, toMs: toMs + shiftMs }
}

/** Convert ms window → unix-seconds pair for app time-range state. */
export function toUnixTimeRangeSeconds(range: ChartTimeRangeMs): [number, number] | null {
  const start = Math.round(range.fromMs) / 1000
  const end = Math.round(range.toMs) / 1000
  if (!(end > start)) {
    return null
  }
  return [start, end]
}

/**
 * Category-axis time-tick metadata (set by `buildHeatmapOption`).
 * The pan preview reuses the static tick grid (`phaseMs + k * intervalMs`) so
 * label times keep their absolute values and slide with the drag — the same
 * rules as the timeseries time-axis pan — and fills the exposed edge with
 * continuation ticks instead of leaving it blank.
 */
export interface RawChartCategoryTimeTicks {
  /** Start of the original data grid, independent of the tick anchor. */
  startMs?: number
  /** Locked tick interval (ms) from the pre-drag axis. */
  intervalMs: number
  /** Phase anchor (pre-drag window start) keeping tick times absolute. */
  phaseMs: number
  /** Pre-drag window span (ms) — drives day-scale label formats. */
  spanMs: number
}

type XAxisOption = {
  type?: string
  min?: number
  max?: number
  interval?: number
  data?: unknown[]
  tickPhaseMs?: number
  displayedWindow?: ChartTimeRangeMs
  /** Set by `buildHeatmapOption` — lets the pan preview slide/complete time labels. */
  rawChartTimeTicks?: RawChartCategoryTimeTicks
}

function readPrimaryXAxis(chart: ECharts): XAxisOption | null {
  try {
    const option = chart.getOption() as { xAxis?: XAxisOption[] | XAxisOption }
    const axis = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis
    return axis ?? null
  } catch {
    return null
  }
}

export function readAxisWindowMs(chart: ECharts, axis = readPrimaryXAxis(chart)): ChartTimeRangeMs | null {
  if (!axis) return null
  if (axis.type === 'category') {
    const meta = axis.rawChartTimeTicks
    if (axis.displayedWindow) return axis.displayedWindow
    if (!meta) return null
    const fromMs = meta.startMs ?? meta.phaseMs
    return { fromMs, toMs: fromMs + meta.spanMs }
  }
  const fromMs = Number(axis.min)
  const toMs = Number(axis.max)
  if (Number.isFinite(fromMs) && Number.isFinite(toMs) && toMs > fromMs) {
    return { fromMs, toMs }
  }
  return null
}

/**
 * Map a plot pixel onto an authoritative time window.
 * Category axes cannot use `convertFromPixel` — that returns a rank, not a timestamp.
 */
export function plotPixelToTimeMs(
  pixelX: number,
  gridX: number,
  plotWidthPx: number,
  window: ChartTimeRangeMs
): number | null {
  if (!(plotWidthPx > 0) || !(window.toMs > window.fromMs)) {
    return null
  }
  if (pixelX <= gridX) return window.fromMs
  if (pixelX >= gridX + plotWidthPx) return window.toMs
  const ratio = (pixelX - gridX) / plotWidthPx
  return window.fromMs + ratio * (window.toMs - window.fromMs)
}

// ECharts rounds category ranks. Shift both edges by the same whole number
// of bands so the cells keep their width, including on consecutive pans.
export function computeCategoryPanExtent(categoryCount: number, offsetMs: number, stepMs: number) {
  const min = Math.round(offsetMs / stepMs)
  return { min, max: min + categoryCount - 1 }
}

export function getGridRect(chart: ECharts): { x: number; y: number; width: number; height: number } | null {
  try {
    const model = (
      chart as unknown as {
        getModel: () => {
          getComponent?: (
            name: string,
            index: number
          ) => { coordinateSystem?: { getRect?: () => { x: number; y: number; width: number; height: number } } }
        }
      }
    ).getModel()
    const rect = model.getComponent?.('grid', 0)?.coordinateSystem?.getRect?.()
    if (rect && rect.width > 0 && rect.height > 0) {
      return rect
    }
  } catch {
    // fall through
  }
  return null
}

function clearZoomGraphic(chart: ECharts) {
  try {
    chart.setOption(
      {
        graphic: [
          {
            id: ZOOM_SELECT_GRAPHIC_ID,
            $action: 'remove',
            type: 'rect',
          },
        ],
      },
      false
    )
  } catch {
    // chart may be disposed
  }
}

function drawZoomGraphic(chart: ECharts, gridY: number, gridHeight: number, left: number, right: number) {
  const x = Math.min(left, right)
  const width = Math.abs(right - left)
  chart.setOption(
    {
      graphic: [
        {
          id: ZOOM_SELECT_GRAPHIC_ID,
          type: 'rect',
          shape: {
            x,
            y: gridY,
            width,
            height: gridHeight,
          },
          style: {
            fill: 'rgba(112, 47, 237, 0.12)',
            stroke: 'rgba(112, 47, 237, 0.45)',
            lineWidth: 1,
          },
          silent: true,
          z: 100,
        },
      ],
    },
    false
  )
}

export interface CategoryPanLabelHandlers {
  interval: (index: number) => boolean
  formatter: (value: unknown, index: number) => string
}

/**
 * Time labels for a panned category axis (ECharts heatmap x drag).
 * Category labels can only render on band positions, so ticks from the phase
 * grid map onto the uniform band grid (`bandMs[0] + rank * stepMs`): existing
 * labels keep their times, and the leading edge exposed by the drag (e.g. the
 * left side when dragging right) is filled with continuation ticks.
 */
export function buildPanPreviewCategoryLabels(
  bandTimesMs: number[],
  extent: { min: number; max: number },
  ticks: RawChartCategoryTimeTicks,
  windowStartMs?: number
): CategoryPanLabelHandlers | null {
  const firstBandMs = Number(bandTimesMs[0])
  const stepMs = bandTimesMs.length >= 2 ? Number(bandTimesMs[1]) - Number(bandTimesMs[0]) : Number.NaN
  if (!Number.isFinite(firstBandMs) || !(stepMs > 0) || !(ticks.intervalMs > 0)) {
    return null
  }
  const bandStartMs = (ticks.startMs ?? ticks.phaseMs) + extent.min * stepMs
  const fromMs = windowStartMs ?? bandStartMs
  const times = generateAlignedTimeAxisTicks(fromMs, fromMs + ticks.spanMs, ticks.intervalMs, ticks.phaseMs)
  const labelByRank = mapTimeTicksToCategoryIndexes(times, firstBandMs + (fromMs - bandStartMs), stepMs)
  return {
    // `interval` receives the absolute band rank.
    interval: (index: number) => labelByRank.has(index),
    // `formatter` receives an extent-relative index (tickValue - scaleExtent[0]).
    formatter: (_value: unknown, index: number) => {
      const tickMs = labelByRank.get(index + extent.min)
      return tickMs != null ? formatTimeAxisLabel(tickMs, ticks.spanMs, ticks.intervalMs) : ''
    },
  }
}

// Keep category ranks relative to the original data even after multiple
// pans and resizes while the replacement data is still loading.
export function categoryPanAxis(bands: number[], meta: RawChartCategoryTimeTicks, range: ChartTimeRangeMs) {
  const step = bands[1] - bands[0] || meta.spanMs
  const extent = computeCategoryPanExtent(bands.length, range.fromMs - (meta.startMs ?? meta.phaseMs), step)
  const labels = buildPanPreviewCategoryLabels(bands, extent, meta, range.fromMs)
  return {
    ...extent,
    displayedWindow: range,
    rawChartTimeTicks: meta,
    ...(labels ? { axisLabel: labels, splitLine: { interval: labels.interval } } : {}),
  }
}

// Capture the plot bounds and tick metadata once, before applying transient options.
function createPanPreview(
  chart: ECharts,
  axis: XAxisOption,
  origin: ChartTimeRangeMs,
  rect: { x: number; y: number; width: number; height: number }
) {
  const grid = { containLabel: false, left: rect.x, top: rect.y, width: rect.width, height: rect.height }
  const bands = axis.data?.map(Number) ?? []
  const meta = axis.rawChartTimeTicks
  return (dx: number) => {
    const next = computePanRange(origin.fromMs, origin.toMs, dx, rect.width) ?? origin
    if (meta) {
      chart.setOption({ grid, xAxis: categoryPanAxis(bands, meta, next) })
      return next
    }
    const {
      ticks: _ticks,
      intervalMs: _intervalMs,
      phaseMs: _phaseMs,
      ...xAxis
    } = buildPanPreviewTimeAxis(next.fromMs, next.toMs, {
      plotWidthPx: rect.width,
      phaseMs: axis.tickPhaseMs ?? origin.fromMs,
      intervalMs: axis.interval,
    })
    chart.setOption({ grid, xAxis })
    return next
  }
}

export function resolveZoomRangeMs(
  startX: number,
  endX: number,
  gridX: number,
  width: number,
  origin: ChartTimeRangeMs
) {
  const fromMs = plotPixelToTimeMs(Math.min(startX, endX), gridX, width, origin)
  const toMs = plotPixelToTimeMs(Math.max(startX, endX), gridX, width, origin)
  return fromMs != null && toMs != null && toMs > fromMs ? { fromMs, toMs } : null
}

function hideTip(chart: ECharts) {
  try {
    chart.dispatchAction({ type: 'hideTip' })
  } catch {
    // chart may be disposed
  }
}

export interface TimeInteractionHandlers {
  restoreOptions: () => void
  commitPan: (range: ChartTimeRangeMs) => void
  /** Called on pan/zoom commit. */
  onTimeRangeMs: (range: ChartTimeRangeMs) => void
  /** While true, host should not push option updates that reset the axis. */
  onInteractionLock?: (locked: boolean) => void
  isEnabled?: () => boolean
}

type DragMode = 'zoom' | 'pan'

/**
 * Grafana-style plot zoom + x-axis pan.
 * Uses document pointer listeners so release outside the canvas still commits.
 */
export function attachTimeInteraction(
  chart: ECharts,
  handlers: TimeInteractionHandlers
): {
  destroy: () => void
  onAxisPointerDown: (e: PointerEvent) => void
} {
  const dom = chart.getDom()

  let cancelDrag: (() => void) | null = null

  const localXFromClient = (clientX: number) => {
    const bounds = dom.getBoundingClientRect()
    return clientX - bounds.left
  }

  const localYFromClient = (clientY: number) => {
    const bounds = dom.getBoundingClientRect()
    return clientY - bounds.top
  }

  const beginDrag = (e: PointerEvent, nextMode: DragMode) => {
    if (handlers.isEnabled && !handlers.isEnabled()) {
      return
    }
    if (e.button !== 0 || isModifierBlockedZoom(e)) {
      return
    }

    const rect = getGridRect(chart)
    if (!rect || !(rect.width > 0)) {
      return
    }

    if (cancelDrag) return
    const axis = readPrimaryXAxis(chart)
    const origin = readAxisWindowMs(chart, axis)
    if (!origin || !axis) return
    e.preventDefault()
    e.stopPropagation()
    const listeners = new AbortController()
    const { signal } = listeners
    const startX = localXFromClient(e.clientX)
    const { x, y, width, height } = rect
    const clamp = (px: number) => Math.max(x, Math.min(x + width, px))
    let frame: number | undefined
    let zoomDrawn = false
    let latestX = startX
    const threshold = nextMode === 'zoom' ? GRAFANA_MIN_ZOOM_DIST_PX : MIN_PAN_DIST_PX
    const preview = createPanPreview(chart, axis, origin, rect)
    let lastPan: ReturnType<typeof preview> | undefined
    let renderedX = startX
    const render = () => {
      frame = undefined
      const dx = latestX - startX
      if (!zoomDrawn && !lastPan && Math.abs(dx) < threshold) return
      hideTip(chart)
      if (nextMode === 'zoom') {
        zoomDrawn = true
        drawZoomGraphic(chart, y, height, startX, clamp(latestX))
      } else {
        lastPan = preview(dx)
        renderedX = latestX
      }
    }
    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== e.pointerId) return
      event.preventDefault()
      latestX = localXFromClient(event.clientX)
      if (frame === undefined) frame = requestAnimationFrame(render)
    }
    function finish(range: ChartTimeRangeMs | null) {
      if (frame !== undefined) cancelAnimationFrame(frame)
      listeners.abort()
      cancelDrag = null
      if (zoomDrawn) clearZoomGraphic(chart)
      // Pointerup may have applied the only preview, including a zero-ms pan.
      if (lastPan) {
        if (range) handlers.commitPan(range)
        else handlers.restoreOptions()
      }
      handlers.onInteractionLock?.(false)
      if (range) handlers.onTimeRangeMs(range)
    }
    function onCancel() {
      finish(null)
    }
    function onUp(event: PointerEvent) {
      if (event.pointerId !== e.pointerId) return
      const endX = localXFromClient(event.clientX)
      const dx = endX - startX
      if (Math.abs(dx) < threshold) {
        finish(null)
        return
      }
      if (nextMode === 'pan') {
        // Pointerup can precede the queued animation frame.
        if (!lastPan || renderedX !== endX) lastPan = preview(dx)
        finish(lastPan.fromMs === origin.fromMs ? null : lastPan)
      } else finish(resolveZoomRangeMs(startX, endX, x, width, origin))
    }
    cancelDrag = onCancel
    handlers.onInteractionLock?.(true)
    document.addEventListener('pointermove', onMove, { signal })
    document.addEventListener('pointerup', onUp, { signal })
    document.addEventListener('pointercancel', onCancel, { signal })
    window.addEventListener('blur', onCancel, { signal })
  }

  const onAxisPointerDown = (e: PointerEvent) => {
    beginDrag(e, 'pan')
  }

  const onPlotPointerDown = (e: PointerEvent) => {
    // Axis overlay handles pan; ignore events that originated there.
    if ((e.target as HTMLElement | null)?.dataset?.rawChartAxisPan === '1') {
      return
    }
    if (handlers.isEnabled && !handlers.isEnabled()) {
      return
    }
    if (e.button !== 0 || isModifierBlockedZoom(e)) {
      return
    }
    const rect = getGridRect(chart)
    if (!rect) {
      return
    }
    const x = localXFromClient(e.clientX)
    const y = localYFromClient(e.clientY)
    const inPlot = x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
    if (!inPlot) {
      return
    }
    beginDrag(e, 'zoom')
  }

  const onDblClick = (e: MouseEvent) => {
    if (handlers.isEnabled && !handlers.isEnabled()) {
      return
    }
    if (isModifierBlockedZoom(e)) {
      return
    }
    const rect = getGridRect(chart)
    if (!rect) {
      return
    }
    const x = localXFromClient(e.clientX)
    const y = localYFromClient(e.clientY)
    const inPlot = x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
    if (!inPlot) {
      return
    }
    const window = readAxisWindowMs(chart)
    if (!window) {
      return
    }
    handlers.onTimeRangeMs(computeZoomOutRange(window.fromMs, window.toMs))
  }

  dom.addEventListener('pointerdown', onPlotPointerDown)
  dom.addEventListener('dblclick', onDblClick)

  return {
    destroy: () => {
      cancelDrag?.()
      dom.removeEventListener('pointerdown', onPlotPointerDown)
      dom.removeEventListener('dblclick', onDblClick)
    },
    onAxisPointerDown,
  }
}

export default attachTimeInteraction
