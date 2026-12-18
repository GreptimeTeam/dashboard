import { expect, it } from 'vitest'
import countPoints from './count-points'

const columns = [{ data_type: 'TimestampSecond' }, { data_type: 'UInt64' }, { data_type: 'TimestampMicrosecond' }]

it('keeps the same single bar at the event time after fractional pans within a minute', () => {
  const rows = [[60, 4, 85345000]]
  expect(countPoints(rows, columns, 60000, [80, 140])).toEqual([[85345, 4, 85345]])
  expect(countPoints(rows, columns, 60000, [79.992, 140])).toEqual([[85345, 4, 85345]])
  expect(countPoints(rows, columns, 60000, [80.235, 140])).toEqual([[85345, 4, 85345]])
})

it('centers adjacent bars within their visible bins while retaining tooltip timestamps', () => {
  const rows = [
    [120, 3, 125000000],
    [60, 4, 119999000],
  ]
  expect(countPoints(rows, columns, 60000, [119, 180])).toEqual([
    [119500, 4, 119999],
    [150000, 3, 120000],
  ])
  expect(countPoints(rows, columns, 60000, [60, 121])).toEqual([
    [90000, 4, 60000],
    [120500, 3, 120000],
  ])
})
