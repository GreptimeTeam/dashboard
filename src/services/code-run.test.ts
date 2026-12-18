import { expect, it, vi } from 'vitest'
import { runCode } from './code-run'

const { runSQL, runPromQL } = vi.hoisted(() => ({ runSQL: vi.fn(), runPromQL: vi.fn() }))
vi.mock('@/api/editor', () => ({ default: { runSQL, runPromQL } }))
vi.mock('@/api/pipeline', () => ({ postPipelineLogs: vi.fn() }))
vi.mock('@/store', () => ({ useAppStore: () => ({ database: 'public', userTimezone: 'UTC' }) }))
vi.mock('@arco-design/web-vue/es/message', () => ({ default: { success: vi.fn() } }))

const run = (sql: string) =>
  runCode(sql, 'sql', false, undefined, 'result', 'run-all', undefined, { scrollPaging: true })

it('logs the exact SQL batch sent while keeping original statements for results and reruns', async () => {
  const sql = 'SELECT 1; SELECT 2 LIMIT 5;'
  const records = { schema: { column_schemas: [] }, rows: [] }
  runSQL.mockResolvedValueOnce({ output: [{ records }, { records }] })
  const result = await run(sql)
  expect(result.log?.executedSql).toBe('SELECT 1\nLIMIT 10001; SELECT 2 LIMIT 5;')
  expect(result.log?.executedSql).toBe(runSQL.mock.lastCall?.[0])
  expect(result.log?.codeInfo).toBe(sql)
  expect(result.log?.statements?.map((s) => s.queryText)).toEqual(['SELECT 1;', 'SELECT 2 LIMIT 5;'])
  expect(result.results?.map((r) => r.query)).toEqual(['SELECT 1;', 'SELECT 2 LIMIT 5;'])
})

it('keeps the failed SQL request separate from the editor text', async () => {
  const sql = 'SELECT * FROM missing;'
  runSQL.mockRejectedValueOnce({ error: 'Table not found' })
  const result = await run(sql)
  expect(result.log?.executedSql).toBe('SELECT * FROM missing\nLIMIT 10001;')
  expect(result.log?.executedSql).toBe(runSQL.mock.lastCall?.[0])
  expect(result.log?.codeInfo).toBe(sql)
  expect(result.log?.statements?.[0].queryText).toBe(sql)
})

it('logs the first page with the frozen clock and keeps the original NOW() for reruns', async () => {
  const sql = 'SELECT ts FROM t WHERE ts <= NOW() ORDER BY ts DESC;'
  const schema = {
    column_schemas: ['Column', 'Type', 'Semantic Type', 'Null'].map((name) => ({ name, data_type: 'String' })),
  }
  runSQL
    .mockResolvedValueOnce({
      output: [{ records: { schema, rows: [['ts', 'TimestampMillisecond', 'TIMESTAMP', 'NO']] } }],
    })
    .mockResolvedValueOnce({ output: [{ records: { rows: [['123000000']] } }] })
    .mockResolvedValueOnce({
      output: [
        {
          records: {
            schema: { column_schemas: [{ name: 'ts', data_type: 'TimestampMillisecond', semantic_type: 'TIMESTAMP' }] },
            rows: [[100]],
          },
        },
      ],
    })
  const result = await run(sql)
  expect(result.log?.executedSql).toBe(
    'SELECT ts FROM t WHERE ts <= CAST(123000000 AS TIMESTAMP(9))\nORDER BY ts DESC\nLIMIT 1001'
  )
  expect(result.log?.executedSql).toBe(runSQL.mock.lastCall?.[0])
  expect(result.log?.codeInfo).toBe(sql)
  expect(result.results?.[0].query).toBe(sql)
})

it('keeps the submitted PromQL range on the chart and log even when the form changes', async () => {
  const form = { time: 0, range: ['1797579374', '1797579974'], step: '' }
  runPromQL.mockImplementationOnce(async () => {
    form.range[0] = '0'
    form.step = '30s'
    return { output: [{ records: { schema: { column_schemas: [] }, rows: [] } }] }
  })
  const result = await runCode('aspnetcore_memory_pool_rented_bytes_total', 'promql', false, form)
  expect(runPromQL.mock.lastCall?.[1]).toEqual({ time: 0, range: ['1797579374', '1797579974'], step: '2s' })
  expect(result.lastResult?.promRange).toEqual({ start: 1797579374, end: 1797579974, step: 2 })
  expect(result.log?.promInfo).toMatchObject({ Step: '2s' })
})
