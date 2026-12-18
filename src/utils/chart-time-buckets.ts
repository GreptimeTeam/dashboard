// Reserve one row for a window that starts partway through a bucket.
export const COUNT_BUCKET_LIMIT = 200
const TARGET_BUCKET_PX = 10
const STEPS_SEC = [
  1, 2, 3, 5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 10800, 14400, 21600, 28800, 43200, 86400,
]

/** Use the requested span, independent of sample density, tick spacing and pan position. */
export function countBucketSeconds(range: readonly [number, number] | null, widthPx: number) {
  if (!range) return 60
  const spanSeconds = Math.round((range[1] - range[0]) * 1000) / 1000
  const target = Math.max(1, (widthPx > 0 ? widthPx : 1000) / TARGET_BUCKET_PX)
  const ideal = spanSeconds / target
  const minimum = spanSeconds / (COUNT_BUCKET_LIMIT - 1)
  const days = Math.max(1, Math.ceil(minimum / 86400), Math.round(ideal / 86400))
  return STEPS_SEC.reduce((best, step) => {
    if (step < minimum) return best
    return Math.abs(step - ideal) < Math.abs(best - ideal) ? step : best
  }, days * 86400)
}
