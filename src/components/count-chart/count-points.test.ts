import { expect, it } from 'vitest'
import countPoints from './count-points'

const columns = [{ data_type: 'TimestampSecond' }, { data_type: 'UInt64' }, { data_type: 'TimestampMicrosecond' }]

it('keeps the same single bar at the event time after fractional pans within a minute', () => {
  const rows = [[60, 4, 85345000]]
  expect(countPoints(rows, columns, 80)).toEqual([[85345, 4]])
  expect(countPoints(rows, columns, 79.992)).toEqual([[85345, 4]])
  expect(countPoints(rows, columns, 80.235)).toEqual([[85345, 4]])
})

it('retains full bin boundaries and positions the clipped bucket at its first event', () => {
  const rows = [
    [120, 3, 125000000],
    [60, 4, 85345000],
  ]
  expect(countPoints(rows, columns, 80)).toEqual([
    [85345, 4],
    [120000, 3],
  ])
  expect(countPoints(rows, columns, 60)).toEqual([
    [60000, 4],
    [120000, 3],
  ])
})
