import { it, expect, vi } from 'vitest'
import lookup from '@/utils/table-query-schema-lookup'
import { prepareScrollQuery, readFirstPage } from './scroll-query'

vi.mock('@/utils/table-query-schema-lookup', () => ({ default: vi.fn() }))
vi.mock('@/api/editor', () => ({ default: {} }))
const prepare = (sql: string) => prepareScrollQuery(sql, 'public', new AbortController().signal)
const ordered = 'SELECT * FROM t ORDER BY ts DESC'

it('caps a failed schema lookup and distinguishes exact totals from truncated previews', async () => {
  vi.mocked(lookup).mockRejectedValueOnce(new Error('schema unavailable'))
  const query = await prepare(`${ordered}; -- tail`)
  expect(query.execSql).toBe(`${ordered}\nLIMIT 10001; -- tail`)
  const records = { schema: { column_schemas: [] }, rows: Array(10000).fill([]) }
  expect(readFirstPage(query, records).limitNotice).toBeUndefined()
  records.rows.push([])
  const page = readFirstPage(query, records)
  expect(page.limitNotice).toBe('preview')
  expect(page.paging).toBeUndefined()
  expect(page.records.rows).toHaveLength(10000)
})

it('passes every metadata row to the virtual table without paging', async () => {
  const query = await prepare('SELECT * FROM "information_schema"."columns";')
  expect(query.execSql).toBe('SELECT * FROM "information_schema"."columns"\nLIMIT 10001;')
  const records = { schema: { column_schemas: [] }, rows: Array(3562).fill([]) }
  const page = readFirstPage(query, records)
  expect(page.records).toBe(records)
  expect(page.paging).toBeUndefined()
  expect(page.limitNotice).toBeUndefined()
})

it('leaves a larger explicit limit and all its returned rows untouched', async () => {
  const sql = 'SELECT * FROM t LIMIT 12000;'
  const query = await prepare(sql)
  expect(query.execSql).toBe(sql)
  const records = { schema: { column_schemas: [] }, rows: Array(12000).fill([]) }
  expect(readFirstPage(query, records)).toEqual({ records })
})

it('caps only eligible selects inside batches and preserves explicitly bounded SQL', async () => {
  const sql = `SELECT 1; ${ordered}; ${ordered} LIMIT 0;`
  expect((await prepare(sql)).execSql).toBe(`SELECT 1\nLIMIT 10001; ${ordered}\nLIMIT 10001; ${ordered} LIMIT 0;`)
  expect((await prepare(`${ordered} LIMIT 20000;`)).execSql).toBe(`${ordered} LIMIT 20000;`)
})

it('limits the original projection when the timestamp is only in ORDER BY', async () => {
  const sql = 'SELECT "trace_id" FROM "public"."opentelemetry_logs" ORDER BY "timestamp" DESC'
  const query = await prepare(`${sql};`)
  expect(query.execSql).toBe(`${sql}\nLIMIT 10001;`)
  expect(query.plan).toBeUndefined()
  const schema = { column_schemas: [{ name: 'trace_id', data_type: 'String' }] }
  const records = { schema, rows: Array(1000).fill(['trace']) }
  expect(readFirstPage(query, records).limitNotice).toBeUndefined()
  records.rows.push(['extra'])
  const page = readFirstPage(query, records)
  expect(page.records.schema).toEqual(schema)
  expect(page.records.rows).toHaveLength(1001)
  expect(page.limitNotice).toBeUndefined()
  expect(page.paging).toBeUndefined()
  expect((await prepare(`${sql} LIMIT 42;`)).execSql).toBe(`${sql} LIMIT 42;`)
})

it('uses the same page size across a batch with and without a projected cursor', async () => {
  const sql = 'SELECT id FROM t ORDER BY ts'
  const query = await prepareScrollQuery(`${sql}; ${ordered};`, 'public', new AbortController().signal, {
    previewLimit: 2,
  })
  expect(query.execSql).toBe(`${sql}\nLIMIT 3; ${ordered}\nLIMIT 3;`)
  const records = { schema: { column_schemas: [] }, rows: Array(3).fill([]) }
  expect(readFirstPage(query, records, 0).records.rows).toHaveLength(2)
  expect(readFirstPage(query, records, 1).records.rows).toHaveLength(2)
})

it.each([
  'SELECT * FROM t',
  '/* LIMIT 1 */ SELECT * FROM t -- LIMIT 2',
  'SELECT * FROM t ORDER BY length(id)',
  'SELECT ts AS at_time FROM t ORDER BY at_time',
  'SELECT * FROM t WHERE ts >= CURRENT_TIMESTAMP ORDER BY ts',
  'select distinct id from t',
  'SELECT COUNT(*) FROM t',
  'SELECT id, max(ts) FROM t GROUP BY id HAVING COUNT(*) > 1',
  'SELECT a.id FROM a JOIN b ON a.id = b.id',
  'SELECT id FROM a UNION ALL SELECT id FROM b',
  'SELECT row_number() OVER (ORDER BY ts) FROM t',
  'SELECT * FROM (SELECT * FROM t LIMIT 1) x',
  'WITH a AS (SELECT * FROM t LIMIT 5) SELECT * FROM a',
  'WITH RECURSIVE a AS (SELECT 1) SELECT * FROM a',
  'SELECT * FROM t WHERE id IN (SELECT id FROM u LIMIT 2) ORDER BY ts',
  'SELECT "limit", `fetch`, $$LIMIT 1;$$ FROM t /* LIMIT 2 */',
  "SELECT 'LIMIT 42' FROM t -- ;",
])('bounds the outer SELECT even without a time plan: %s', async (sql) => {
  const query = await prepare(sql)
  expect(query.execSql).toBe(`${sql}\nLIMIT 10001`)
  expect(query.statements[0].text).toBe(sql)
})

it.each([
  'SELECT * FROM t LIMIT 0',
  'SELECT * FROM t LIMIT ALL',
  'SELECT * FROM t LIMIT 12 OFFSET 3',
  'SELECT * FROM t OFFSET 1 ROWS FETCH NEXT 2 ROWS ONLY',
  'WITH a AS (SELECT * FROM t) SELECT * FROM a LIMIT 20000',
  'WITH a AS (SELECT * FROM t) INSERT INTO u SELECT * FROM a',
  'INSERT INTO u SELECT * FROM t',
  'CREATE TABLE u AS SELECT * FROM t',
  'SELECT * INTO u FROM t',
  'EXPLAIN SELECT * FROM t',
  'SHOW TABLES',
])('preserves an explicit bound or a non-result statement: %s', async (sql) => {
  expect((await prepare(sql)).execSql).toBe(sql)
})

it('places limits before OFFSET and row locks while preserving comments and statements', async () => {
  const sql = '  SELECT * FROM t OFFSET 2; -- note\n UPDATE t SET x = 1; SELECT * FROM u FOR UPDATE;'
  expect((await prepare(sql)).execSql).toBe(
    '  SELECT * FROM t \nLIMIT 10001 OFFSET 2; -- note\n UPDATE t SET x = 1; SELECT * FROM u \nLIMIT 10001 FOR UPDATE;'
  )
})
