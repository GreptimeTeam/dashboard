import { describe, expect, it } from 'vitest'
import {
  buildScrollPagingLoadMoreSql,
  directTableSource,
  isUnboundedSelect,
  parseTimePagingSelect,
  shapeScrollPagingSql,
} from './table-query-paging'

const schema = [
  { name: 'ts', dataType: 'TimestampNanosecond', nullable: false },
  { name: 'id', dataType: 'String', nullable: true },
  { name: 'duration', dataType: 'Int64', nullable: true },
]

function shape(sql: string, clock?: string) {
  const select = parseTimePagingSelect(sql)
  return select && shapeScrollPagingSql(select, schema, clock, 2)
}

function requirePage(sql: string, clock?: string) {
  const page = shape(sql, clock)
  if (!page) throw new Error(sql)
  return page
}

describe('Table Query paging SQL', () => {
  it.each(['LIMIT 0', 'LIMIT 100', 'LIMIT ALL', 'FETCH FIRST 5 ROWS ONLY'])(
    'preserves explicit row bounds: %s',
    (clause) => {
      const sql = `SELECT * FROM t ORDER BY ts DESC ${clause}`
      expect(isUnboundedSelect(sql)).toBe(false)
      expect(shape(sql)).toBeNull()
    }
  )

  it.each([
    'SELECT * FROM t',
    'SELECT * FROM t ORDER BY duration DESC',
    'SELECT id FROM t ORDER BY ts',
    'SELECT ts AS x FROM t ORDER BY x',
    'SELECT coalesce(ts, now()) FROM t ORDER BY ts',
    'SELECT * FROM t ORDER BY ts OFFSET 10',
    'SELECT * FROM t ORDER BY ts, length(id)',
    'SELECT * FROM t WHERE ts >= current_timestamp ORDER BY ts',
    "SELECT * FROM t WHERE ts > now('unsupported') ORDER BY ts",
    'SELECT * FROM t WHERE id IN (SELECT id FROM other) ORDER BY ts',
  ])('shows one execution when the query cannot be time-paged: %s', (sql) => {
    expect(isUnboundedSelect(sql)).toBe(true)
    expect(shape(sql)).toBeNull()
  })

  it('keeps qualified sources, the original sort, and line comments intact', () => {
    const sql = 'SELECT t.ts, t.id FROM "db"."t" -- source\nORDER BY t.ts ASC, t.id DESC NULLS LAST -- order'
    const result = requirePage(sql)
    expect(result.execSql).toBe(`${sql}\nLIMIT 3`)
    const page = buildScrollPagingLoadMoreSql(result.plan, ['1700000000000000001', '007'], [0, 1])
    expect(page.next).toContain('t.ts > CAST(1700000000000000001 AS TIMESTAMP(9))')
    expect(page.next).toContain("t.ts = CAST(1700000000000000001 AS TIMESTAMP(9)) AND (t.id < '007' OR t.id IS NULL)")
    expect(page.next).toContain('ORDER BY t.ts ASC, t.id DESC NULLS LAST -- order\nLIMIT 3')
    expect(page.boundary).toContain('LIMIT 10001')
    expect(page.boundary).toContain("t.id = '007'")
  })

  it('uses the right predicates for null sort keys', () => {
    const { plan } = requirePage('SELECT * FROM t ORDER BY ts DESC, id DESC')
    const page = buildScrollPagingLoadMoreSql(plan, ['-1700000000000000001', null], [0, 1])
    expect(page.next).toContain('ts < CAST(-1700000000000000001 AS TIMESTAMP(9))')
    expect(page.next).toContain('AND id IS NOT NULL')
    expect(page.boundary).toContain('AND id IS NULL')
  })

  it('preserves backtick-quoted order columns', () => {
    const { plan } = requirePage('SELECT * FROM `t` ORDER BY `ts` ASC')
    const page = buildScrollPagingLoadMoreSql(plan, ['10'], [0])
    expect(page.next).toContain('`ts` > CAST(10 AS TIMESTAMP(9))')
    expect(page.next).toContain('ORDER BY `ts` ASC')
  })

  it('freezes NOW once and protects the original OR filter, without rewriting literal text', () => {
    const sql =
      "SELECT * FROM t WHERE ts >= now() - INTERVAL '15 minutes' OR id = 'LIMIT 10; now()' -- filter\nORDER BY ts DESC"
    expect(shape(sql)).toBeNull()
    const { plan, execSql } = requirePage(sql, '1797299025791000000')
    expect(execSql).toContain("CAST(1797299025791000000 AS TIMESTAMP(9)) - INTERVAL '15 minutes'")
    expect(execSql).toContain("id = 'LIMIT 10; now()'")
    expect(plan.countSql).toBe(
      "SELECT COUNT(*) FROM t WHERE ts >= CAST(1797299025791000000 AS TIMESTAMP(9)) - INTERVAL '15 minutes' OR id = 'LIMIT 10; now()' -- filter"
    )
    const page = buildScrollPagingLoadMoreSql(plan, ['1797299010000000000'], [0])
    expect(page.next).toContain("'LIMIT 10; now()' -- filter\n) AND")
    expect(page.next).toContain('CAST(1797299025791000000 AS TIMESTAMP(9))')
  })
})

it('keeps WHERE on its own line after a source comment in both requests', () => {
  const { plan } = requirePage('SELECT * FROM t -- source\nWHERE id IS NOT NULL ORDER BY ts')
  const page = buildScrollPagingLoadMoreSql(plan, ['123'], [0])
  expect(page.next).toContain('-- source\nWHERE (')
  expect(page.boundary).toContain('-- source\nWHERE (')
})

it('uses the same two frozen bounds across all requests with qualified lowercase ordering', () => {
  const { plan, execSql } = requirePage(
    'SELECT * FROM t AS q -- source\nWHERE q.ts <= NOW() AND q.ts >= now() - INTERVAL \'10 minutes\' ORDER BY q."ts" asc, q.id desc',
    '1797299025791000000'
  )
  const { next, boundary } = buildScrollPagingLoadMoreSql(plan, ['1797299010000000000', 'x'], [0, 1])
  ;[execSql, plan.countSql, next, boundary].forEach((sql) => {
    expect(sql.match(/1797299025791000000/g)).toHaveLength(2)
    expect(sql).not.toMatch(/now\(/i)
  })
  expect(next).toContain('q."ts" > CAST(')
  expect(next).toContain("q.id < 'x'")
})

describe('direct table column roles', () => {
  it('resolves quoted sources for direct projections with an explicit limit', () => {
    expect(
      directTableSource('SELECT t."host", t.ts FROM "public"."cpu.load" AS t WHERE t.ts > 0 LIMIT 1;')?.parts
    ).toEqual(['public', 'cpu.load'])
  })

  it.each([
    'SELECT max(ts) AS ts FROM cpu',
    'SELECT name AS host FROM cpu',
    'SELECT * FROM (SELECT * FROM cpu) AS cpu',
    'SELECT * FROM cpu JOIN mem USING (host)',
    'SELECT * FROM cpu UNION ALL SELECT * FROM mem',
    'SELECT * FROM cpu; SELECT * FROM mem',
  ])('skips ambiguous source metadata for %s', (sql) => {
    expect(directTableSource(sql)).toBeNull()
  })
})
