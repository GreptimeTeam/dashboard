import { describe, expect, it } from 'vitest'
import {
  andWherePredicate,
  buildKeysetOrderBy,
  buildKeysetPredicate,
  compareKeysetTuple,
  isRowBeyondCursor,
  replaceOrInsertOrderBy,
  toSqlLiteral,
} from './time-keyset'

describe('buildKeysetOrderBy / predicate', () => {
  it('builds time-only ORDER BY', () => {
    expect(buildKeysetOrderBy('ts', 'DESC')).toBe('ORDER BY "ts" DESC')
  })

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

describe('andWherePredicate / replaceOrInsertOrderBy', () => {
  it('ANDs into existing WHERE before ORDER BY', () => {
    const sql = andWherePredicate('SELECT * FROM t WHERE x = 1 ORDER BY "ts" DESC LIMIT 10', '"ts" < 5')
    expect(sql).toBe('SELECT * FROM t WHERE x = 1 AND "ts" < 5 ORDER BY "ts" DESC LIMIT 10')
  })

  it('inserts WHERE when missing', () => {
    expect(andWherePredicate('SELECT * FROM t ORDER BY "ts" DESC', '"ts" < 5')).toBe(
      'SELECT * FROM t WHERE "ts" < 5 ORDER BY "ts" DESC'
    )
  })

  it('inserts WHERE before ORDER BY even when clauses are newline-separated', () => {
    const base = 'SELECT *\nFROM "public"."t"\nORDER BY "greptime_timestamp" DESC'
    const sql = andWherePredicate(base, '"greptime_timestamp" < 1789720573463')
    expect(sql).toMatch(/WHERE "greptime_timestamp" < 1789720573463/)
    expect(sql.indexOf('WHERE')).toBeLessThan(sql.toUpperCase().indexOf('ORDER BY'))
    expect(sql).not.toMatch(/ORDER BY[\s\S]*WHERE/i)
  })

  it('replaces ORDER BY', () => {
    expect(replaceOrInsertOrderBy('SELECT * FROM t ORDER BY "ts" ASC LIMIT 10', 'ORDER BY "ts" DESC')).toBe(
      'SELECT * FROM t ORDER BY "ts" DESC LIMIT 10'
    )
  })

  it('ignores clause keywords inside string literals', () => {
    const sql = replaceOrInsertOrderBy(
      `SELECT * FROM t WHERE note = 'ORDER BY x LIMIT 9' ORDER BY "ts" DESC LIMIT 10`,
      'ORDER BY "ts" ASC'
    )
    expect(sql).toContain(`'ORDER BY x LIMIT 9'`)
    expect(sql).toMatch(/ORDER BY "ts" ASC LIMIT 10$/)
  })

  it('inserts WHERE after a WHERE keyword inside a literal', () => {
    const sql = andWherePredicate(`SELECT * FROM t WHERE note = 'x WHERE y' ORDER BY "ts" DESC`, '"ts" < 5')
    expect(sql).toContain(`note = 'x WHERE y' AND "ts" < 5`)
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
