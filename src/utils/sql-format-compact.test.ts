import { describe, expect, it } from 'vitest'
import { format as sqlFormat } from 'sql-formatter'
import compactFormattedSql from './sql-format-compact'
import { sqlFormatter } from './sql'

const baseFormat = (sql: string) =>
  sqlFormat(sql, {
    language: 'postgresql',
    keywordCase: 'preserve',
    expressionWidth: 100,
    tabWidth: 2,
  })

describe('compactFormattedSql', () => {
  it('keeps clause keywords with their body', () => {
    const formatted = baseFormat('SELECT * FROM "public"."metrics" ORDER BY "ts" DESC LIMIT 100;')
    expect(compactFormattedSql(formatted)).toBe('SELECT * FROM "public"."metrics" ORDER BY "ts" DESC LIMIT 100;')
  })

  it('collapses short statements to one line', () => {
    const formatted = baseFormat('SELECT a, b FROM t WHERE x = 1 LIMIT 10;')
    const compact = compactFormattedSql(formatted)
    expect(compact.includes('\n')).toBe(false)
    expect(compact).toContain('SELECT')
    expect(compact).toContain('FROM t')
  })

  it('does not collapse lines after a -- line comment', () => {
    const formatted = baseFormat('SELECT a -- keep me\nFROM t')
    const compact = compactFormattedSql(formatted)
    expect(compact).toContain('-- keep me')
    expect(compact).toContain('FROM t')
    expect(compact).toContain('\n')
  })
})

describe('sqlFormatter', () => {
  it('returns compact output for a typical select', () => {
    const out = sqlFormatter(
      'SELECT * FROM "public"."container_blockio_io_service_bytes_recursive_total" ORDER BY "greptime_timestamp" DESC LIMIT 100;'
    )
    expect(out.split('\n').length).toBeLessThanOrEqual(4)
    expect(out).toMatch(/SELECT \*/)
    expect(out).toMatch(/LIMIT 100;/)
  })
})
