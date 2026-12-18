import { describe, expect, it } from 'vitest'
import { COUNT_BUCKET_LIMIT, countBucketSeconds } from './chart-time-buckets'

describe('count chart time buckets', () => {
  it.each([
    [1, 1],
    [5, 3],
    [10, 5],
    [30, 15],
    [60, 30],
    [360, 180],
    [1440, 900],
  ])('uses a %i minute window at 1000px', (minutes, seconds) => {
    const span = minutes * 60
    expect(countBucketSeconds([0, span], 1000)).toBe(seconds)
    const start = 1767225600.123
    expect(countBucketSeconds([start, start + span], 1000)).toBe(seconds)
  })

  it('adapts to width and handles unmeasured and unbounded charts', () => {
    expect(countBucketSeconds([0, 1800], 500)).toBe(30)
    expect(countBucketSeconds([0, 1800], 1000)).toBe(15)
    expect(countBucketSeconds([0, 1800], 0)).toBe(15)
    expect(countBucketSeconds(null, 1000)).toBe(60)
  })

  it('fits partial edge buckets inside the query limit even on wide screens', () => {
    ;[0.1, 199, 200, 600, 1800, 86400, 365 * 86400].forEach((span) => {
      const step = countBucketSeconds([0, span], 3840)
      expect(step).toBeGreaterThanOrEqual(1)
      expect(Math.ceil(span / step) + 1).toBeLessThanOrEqual(COUNT_BUCKET_LIMIT)
    })
  })
})
