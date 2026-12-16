import { describe, expect, it } from 'vitest'
import { planSqlAppend } from './sql-insertion'

describe('planSqlAppend', () => {
  it('inserts at the end of a non-newline-terminated document', () => {
    const plan = planSqlAppend(3, false, 'SELECT 1;')
    expect(plan.insert).toBe('\nSELECT 1;')
    expect(plan.selection).toEqual({ from: 13, to: 13 })
  })

  it('does not add a newline to an empty document', () => {
    const plan = planSqlAppend(0, false, 'SELECT 1;')
    expect(plan.insert).toBe('SELECT 1;')
    expect(plan.selection).toEqual({ from: 9, to: 9 })
  })

  it('maps a relative placeholder selection to the absolute document', () => {
    const plan = planSqlAppend(10, false, "SELECT * FROM t WHERE host = ''", { from: 27, to: 27 })
    expect(plan.insert).toContain("''")
    expect(plan.selection).toEqual({ from: 38, to: 38 })
  })

  it('clamps a selection and keeps from <= to', () => {
    const plan = planSqlAppend(0, true, 'abc', { from: 99, to: -5 })
    expect(plan.selection).toEqual({ from: 3, to: 3 })
  })
})
