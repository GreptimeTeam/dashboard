import { describe, expect, it } from 'vitest'
import {
  buildCountSqlFromSelect,
  buildScrollPagingLoadMoreSql,
  parseUserLimit,
  shapeScrollPagingSql,
} from './table-query-paging'

describe('shapeScrollPagingSql', () => {
  it('adds time-only ORDER BY + page LIMIT when ts is known and strips user LIMIT', () => {
    const shaped = shapeScrollPagingSql('SELECT * FROM t ORDER BY "ts" DESC LIMIT 100', {
      tsColumnName: 'ts',
      pageSize: 1000,
    })
    expect(shaped).not.toBeNull()
    if (!shaped) return
    expect(shaped.meta.baseSql).not.toMatch(/LIMIT/i)
    expect(shaped.execSql).toMatch(/ORDER BY "ts" DESC/)
    expect(shaped.execSql).not.toMatch(/ORDER BY "ts" DESC,/)
    expect(shaped.execSql).toMatch(/LIMIT 1000/)
  })

  it('uses user LIMIT as page size when options.pageSize is omitted', () => {
    const shaped = shapeScrollPagingSql('SELECT * FROM t ORDER BY "ts" DESC LIMIT 100', {
      tsColumnName: 'ts',
    })
    expect(shaped).not.toBeNull()
    if (!shaped) return
    expect(shaped.meta.pageSize).toBe(100)
    expect(shaped.meta.baseSql).not.toMatch(/LIMIT/i)
    expect(shaped.execSql).toMatch(/LIMIT 100/)
  })

  it('returns null without a timestamp column', () => {
    expect(shapeScrollPagingSql('SELECT * FROM t', { pageSize: 1000 })).toBeNull()
  })

  it('adds keyset ordering and page LIMIT to an unbounded SELECT *', () => {
    const shaped = shapeScrollPagingSql('SELECT * FROM opentelemetry_logs;', {
      tsColumnName: 'timestamp',
    })
    expect(shaped?.execSql).toBe('SELECT * FROM opentelemetry_logs ORDER BY "timestamp" DESC LIMIT 1000')
  })

  it('does not shape non-select, aggregate, grouped or joined SQL', () => {
    expect(shapeScrollPagingSql('DELETE FROM t WHERE ts > now()', { tsColumnName: 'ts' })).toBeNull()
    expect(shapeScrollPagingSql('SELECT count(*) FROM t', { fallbackTsColumnName: 'ts' })).toBeNull()
    expect(
      shapeScrollPagingSql('SELECT service, count(*) FROM t GROUP BY service ORDER BY count(*) DESC', {
        fallbackTsColumnName: 'ts',
      })
    ).toBeNull()
    expect(shapeScrollPagingSql('SELECT * FROM a JOIN b ON a.id = b.id', { fallbackTsColumnName: 'ts' })).toBeNull()
  })

  it('keeps explicit non-timestamp ordering and offset queries untouched', () => {
    expect(
      shapeScrollPagingSql('SELECT * FROM t ORDER BY duration_nano DESC LIMIT 100', { tsColumnName: 'ts' })
    ).toBeNull()
    expect(
      shapeScrollPagingSql('SELECT * FROM t ORDER BY ts DESC LIMIT 10 OFFSET 5', { tsColumnName: 'ts' })
    ).toBeNull()
  })

  it('falls back to a simple ORDER BY column when schema metadata is unavailable', () => {
    const shaped = shapeScrollPagingSql('SELECT * FROM t ORDER BY ts DESC LIMIT 100')
    expect(shaped).not.toBeNull()
    if (!shaped) return
    expect(shaped.meta.tsColumnName).toBe('ts')
    expect(shaped.execSql).toMatch(/ORDER BY "ts" DESC LIMIT 100/)
  })

  it('handles qualified timestamp ORDER BY and ignores keywords inside literals', () => {
    const shaped = shapeScrollPagingSql(
      "SELECT * FROM t WHERE note = 'ORDER BY not_ts LIMIT 7' ORDER BY t.ts DESC LIMIT 100",
      { tsColumnName: 'ts' }
    )
    expect(shaped).not.toBeNull()
    if (!shaped) return
    expect(shaped.meta.pageSize).toBe(100)
    expect(shaped.execSql).toMatch(/ORDER BY "ts" DESC/)
    expect(shaped.execSql).toContain("'ORDER BY not_ts LIMIT 7'")
    expect(shaped.execSql).toMatch(/LIMIT 100/)
  })
})

describe('parseUserLimit', () => {
  it('returns null when LIMIT is absent', () => {
    expect(parseUserLimit('SELECT * FROM t')).toBeNull()
  })
})

describe('buildCountSqlFromSelect', () => {
  it('wraps the select without ORDER BY / LIMIT', () => {
    expect(
      buildCountSqlFromSelect(
        'SELECT *\nFROM "public"."t"\nWHERE "greptime_timestamp" > 1\nORDER BY "greptime_timestamp" DESC LIMIT 100'
      )
    ).toBe('SELECT COUNT(*) FROM (SELECT *\nFROM "public"."t"\nWHERE "greptime_timestamp" > 1) AS _tq_cnt')
  })
})

describe('buildScrollPagingLoadMoreSql', () => {
  it('adds exclusive time-only predicate for older pages', () => {
    const sql = buildScrollPagingLoadMoreSql(
      {
        baseSql: 'SELECT * FROM t',
        tsColumnName: 'ts',
        orderBy: 'DESC',
        pageSize: 1000,
      },
      { ts: '100' }
    )
    expect(sql).toContain('"ts" < 100')
    expect(sql).toMatch(/ORDER BY "ts" DESC/)
    expect(sql).not.toMatch(/ORDER BY "ts" DESC,/)
    expect(sql).toMatch(/LIMIT 1000/)
  })

  it('keeps WHERE before ORDER BY when baseSql is multiline with ORDER BY', () => {
    const sql = buildScrollPagingLoadMoreSql(
      {
        baseSql:
          'SELECT *\nFROM "public"."aspnetcore_memory_pool_allocated_bytes_total"\nORDER BY "greptime_timestamp" DESC',
        tsColumnName: 'greptime_timestamp',
        orderBy: 'DESC',
        pageSize: 1000,
      },
      { greptime_timestamp: '1789720573463' }
    )
    expect(sql.indexOf('WHERE')).toBeLessThan(sql.toUpperCase().indexOf('ORDER BY'))
    expect(sql).toMatch(/WHERE "greptime_timestamp" < 1789720573463/)
    expect(sql).toMatch(/ORDER BY "greptime_timestamp" DESC/)
    expect(sql).toMatch(/LIMIT 1000/)
    expect(sql).not.toMatch(/ORDER BY[\s\S]*WHERE/i)
  })
})
