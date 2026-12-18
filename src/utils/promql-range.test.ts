import { expect, it } from 'vitest'
import { fillPromPoints, promStepSeconds, resolutionStepSeconds, resolvePromForm } from './promql-range'

it('matches medium resolution and aligns relative requests to the same evaluation grid', () => {
  expect(resolvePromForm({ time: 15, range: [], step: '' }, 1797579933)).toEqual({
    time: 0,
    range: ['1797579033', '1797579933'],
    step: '3s',
  })
  expect(resolvePromForm({ time: 10, range: [], step: '' }, 1797579975)).toEqual({
    time: 0,
    range: ['1797579374', '1797579974'],
    step: '2s',
  })
  expect(resolutionStepSeconds(600, 'low')).toBe(6)
  expect(resolutionStepSeconds(600, 'high')).toBe(1)
})

it('preserves explicit bounds and manual steps', () => {
  const form = { time: 0, range: ['1797579033', '1797579933'], step: '30s' }
  expect(resolvePromForm(form)).toEqual(form)
  expect(resolvePromForm({ ...form, time: 15 }, 1797579933).range).toEqual(['1797579030', '1797579930'])
  expect(promStepSeconds('30s')).toBe(30)
  expect(promStepSeconds('1m')).toBe(60)
  expect(promStepSeconds('500ms')).toBe(0.5)
})

it('uses integer milliseconds for a fractional grid and retains off-grid points', () => {
  expect(
    fillPromPoints(
      [
        [100, 0],
        [300, 5],
      ],
      { start: 0, end: 0.4, step: 0.1 }
    )
  ).toEqual([
    [0, null],
    [100, 0],
    [200, null],
    [300, 5],
    [400, null],
  ])
  expect(
    fillPromPoints(
      [
        [100, 0],
        [2100, 5],
      ],
      { start: 0, end: 3, step: 1 }
    )
  ).toEqual([
    [100, 0],
    [1100, null],
    [2100, 5],
  ])
  expect(
    fillPromPoints(
      [
        [0, 1],
        [0, 2],
      ],
      { start: 0, end: 3, step: 1 }
    )
  ).toEqual([
    [0, 1],
    [0, 2],
  ])
  expect(
    fillPromPoints(
      [
        [0, 1],
        [86400000, 2],
      ],
      { start: 0, end: 86400, step: 0.001 }
    )
  ).toEqual([
    [0, 1],
    [1, null],
    [86400000, 2],
  ])
})
