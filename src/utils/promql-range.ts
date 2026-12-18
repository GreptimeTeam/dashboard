import type { PromForm } from '@/store/modules/code-run/types'

export interface PromRange {
  start: number
  end: number
  step: number
}

const TARGET_POINTS: Record<string, number> = { low: 100, medium: 250, high: 500 }

export function resolutionStepSeconds(spanSeconds: number, resolution = 'medium') {
  if (!Number.isFinite(spanSeconds)) return 30
  const points = TARGET_POINTS[resolution] ?? TARGET_POINTS.medium
  return Math.max(1, Math.floor(spanSeconds / points))
}

export function relativePromRange(end: number, span: number, step: number): [number, number] {
  const stepMs = Math.round(step * 1000)
  const aligned = stepMs > 0 ? (Math.floor((end * 1000) / stepMs) * stepMs) / 1000 : end
  return [aligned - span, aligned]
}

export function promStepSeconds(input: string) {
  const match = input.trim().match(/^(\d+(?:\.\d+)?)(ms|s|m|h|d|w|y)?$/)
  if (!match) return 0
  const units: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400, w: 604800, y: 31536000 }
  return Number(match[1]) * units[match[2] ?? 's']
}

export function autoPromStep(form: PromForm) {
  const span = form.time ? form.time * 60 : Number(form.range?.[1]) - Number(form.range?.[0])
  return resolutionStepSeconds(span)
}

// Freeze once at submission so the API, chart and query log share the same window.
export function resolvePromForm(form: PromForm, now = Math.floor(Date.now() / 1000)): PromForm {
  const step = form.step?.trim() || `${autoPromStep(form)}s`
  const range = form.time
    ? relativePromRange(now, form.time * 60, promStepSeconds(step)).map(String)
    : [...(form.range ?? [])]
  return { time: 0, range, step }
}

type Point = [number, number | null]

// Both endpoints return seconds or subsecond times. Compare in integer ms
// to avoid accumulating float error when a custom step is fractional.
export function fillPromPoints(data: Point[], range: PromRange): Point[] {
  const step = Math.round(range.step * 1000)
  const start = Math.round(range.start * 1000)
  const end = Math.round(range.end * 1000)
  if (!(step > 0 && end >= start) || !data.length) return data
  // Don't expand a sparse long query into millions of empty points or
  // discard real samples if the server returned a different time grid.
  const aligned = data.every(([ms], i) => {
    const t = Math.round(ms)
    return (t - start) % step === 0 && t >= start && t <= end && (!i || t > Math.round(data[i - 1][0]))
  })
  if (!aligned || (end - start) / step > 11000) {
    const points: Point[] = []
    data.forEach((point, i) => {
      if (i && Math.round(point[0] - data[i - 1][0]) > step) points.push([data[i - 1][0] + step, null])
      points.push(point)
    })
    return points
  }
  const values = new Map(data.map(([ms, value]) => [Math.round(ms), value]))
  return Array.from({ length: Math.floor((end - start) / step) + 1 }, (_, i) => {
    const ms = start + i * step
    return [ms, values.get(ms) ?? null]
  })
}
