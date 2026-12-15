import { describe, expect, it } from 'vitest'
import {
  andWherePredicate,
  buildKeysetPredicate,
  compareKeysetTuple,
  isRowBeyondCursor,
  toSqlLiteral,
} from './time-keyset'

describe('buildKeysetPredicate', () => {
  it('builds exclusive older predicate', () => {
    expect(buildKeysetPredicate('ts', { ts: 100 }, 'older')).toBe('"ts" < 100')
  })

  it('builds exclusive newer predicate', () => {
    expect(buildKeysetPredicate('ts', { ts: '100' }, 'newer')).toBe('"ts" > 100')
  })
})

describe('compareKeysetTuple / isRowBeyondCursor', () => {
  it('orders by timestamp without ms collapse', () => {
    const a = { ts: '1700000000000000001' }
    const b = { ts: '1700000000000000002' }
    expect(compareKeysetTuple(a, b, 'ts')).toBeLessThan(0)
  })

  it('treats equal ts as not beyond cursor', () => {
    const cursor = { ts: '100' }
    expect(isRowBeyondCursor({ ts: '99' }, cursor, 'ts', 'older')).toBe(true)
    expect(isRowBeyondCursor(cursor, cursor, 'ts', 'older')).toBe(false)
    expect(isRowBeyondCursor({ ts: '101' }, cursor, 'ts', 'older')).toBe(false)
  })
})

describe('andWherePredicate', () => {
  it('guards a disjunction before applying the cursor', () => {
    const sql = andWherePredicate('SELECT * FROM t WHERE a = 1 OR b = 2 ORDER BY ts DESC LIMIT 10', 'ts < 5')
    expect(sql).toBe('SELECT * FROM t WHERE (\na = 1 OR b = 2\n) AND (ts < 5)\nORDER BY ts DESC LIMIT 10')
  })

  it('inserts WHERE after a line comment and before ORDER BY', () => {
    const sql = andWherePredicate('SELECT * FROM t -- comment\nORDER BY ts DESC', 'ts < 5')
    expect(sql).toBe('SELECT * FROM t -- comment\nWHERE (ts < 5)\nORDER BY ts DESC')
  })

  it('ignores clause names inside filters', () => {
    const sql = andWherePredicate("SELECT * FROM t WHERE note = 'WHERE ORDER BY x' -- comment\nORDER BY ts", 'ts > 5')
    expect(sql).toContain("note = 'WHERE ORDER BY x' -- comment\n) AND (ts > 5)")
  })
})

describe('toSqlLiteral', () => {
  it('leaves digit strings bare', () => {
    expect(toSqlLiteral('123')).toBe('123')
    expect(toSqlLiteral(45)).toBe('45')
  })

  it('quotes text', () => {
    expect(toSqlLiteral("a'b")).toBe("'a''b'")
  })
})
