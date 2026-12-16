import { describe, expect, it } from 'vitest'
import { getTimeColumnClassNames } from './vxe-columns'

describe('getTimeColumnClassNames', () => {
  it('keeps the toggle cursor on non-primary time columns with row detail enabled', () => {
    expect(getTimeColumnClassNames(false, true, { tsCellDetail: true, tsToggle: true })).toBe(
      'timestamp-cell timestamp-cell--toggle'
    )
  })

  it('uses the row-detail link cursor only for the primary timestamp cell', () => {
    expect(getTimeColumnClassNames(true, true, { tsCellDetail: true, tsToggle: true })).toBe(
      'timestamp-cell ts-cell-detail-link'
    )
  })

  it('drops the toggle cursor when timestamp toggling is disabled', () => {
    expect(getTimeColumnClassNames(false, true, { tsCellDetail: true, tsToggle: false })).toBe('timestamp-cell')
  })
})
