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
  expect(page.records.rows).toHaveLength(10000)
})
it('caps only eligible selects inside batches and preserves explicitly bounded SQL', async () => {
  const sql = `SELECT 1; ${ordered}; ${ordered} LIMIT 0;`
  expect((await prepare(sql)).execSql).toBe(sql.replace('DESC;', 'DESC\nLIMIT 10001;'))
  expect((await prepare(`${ordered} LIMIT 20000;`)).execSql).toBe(`${ordered} LIMIT 20000;`)
})
