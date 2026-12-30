import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'

import {
  buildRootSpanPickerColumns,
  buildRootSpanSelectSql,
  buildTracesContextWhere,
  fetchRedTimeseries,
  fetchRootSpanList,
  hasMissingColumns,
  rootSpanDefaultColumns,
  rootSpanRequestedColumns,
} from './traces'
import type { DrilldownContext } from '../context'
import type { SpanScope } from '../traces/red-queries'

const runSQL = vi.fn()

vi.mock('@/api/editor', () => ({ default: { runSQL: (...args: unknown[]) => runSQL(...args) } }))
vi.mock('../signal-database', () => ({ boundSignalDatabase: () => 'public' }))

const COLUMNS = ['timestamp', 'parent_span_id', 'trace_id', 'span_name', 'service_name', 'duration_nano']

function fakeCtx(scope: SpanScope, filters: Array<{ key: string; op: string; value: string }> = []): DrilldownContext {
  return {
    semantics: {
      traces: {
        table: ref('opentelemetry_traces'),
        database: ref('public'),
        columns: ref(COLUMNS),
        columnTypes: ref({}),
        fieldMap: ref({ time: 'timestamp', parentSpanId: 'parent_span_id', traceId: 'trace_id' }),
      },
      logs: { database: ref('public') },
    },
    connection: { databaseFor: () => 'public' },
    query: {
      unixTimeRange: () => [100, 200],
      filters: ref(filters),
      time: ref(30),
      rangeTime: ref([]),
    },
    ui: { spanScope: ref(scope) },
    session: { traceLogs: { traceServices: new Map() } },
  } as unknown as DrilldownContext
}

function recordsResponse(columns: string[], rows: unknown[][]) {
  return {
    output: [
      {
        records: {
          schema: {
            column_schemas: columns.map((name) => ({
              name,
              data_type: name === 'timestamp' ? 'TimestampNanosecond' : 'Int64',
            })),
          },
          rows,
        },
      },
    ],
  }
}

const sqlAt = (index: number) => String(runSQL.mock.calls[index]?.[0] ?? '')

describe('span scope', () => {
  beforeEach(() => {
    runSQL.mockReset()
  })

  describe('buildTracesContextWhere', () => {
    it('restricts to root spans in root scope', () => {
      expect(buildTracesContextWhere(fakeCtx('root'))).toContain('"parent_span_id" IS NULL')
    })

    it('does not restrict to root spans in all scope', () => {
      expect(buildTracesContextWhere(fakeCtx('all'))).not.toContain('parent_span_id')
    })

    it('lets an explicit rootOnly override the scope', () => {
      expect(buildTracesContextWhere(fakeCtx('all'), { rootOnly: true })).toContain('"parent_span_id" IS NULL')
      expect(buildTracesContextWhere(fakeCtx('root'), { rootOnly: false })).not.toContain('parent_span_id')
    })

    it('drops label chips when includeFilters is false', () => {
      const ctx = fakeCtx('all', [{ key: 'service_name', op: '=', value: 'gateway' }])
      expect(buildTracesContextWhere(ctx)).toContain('gateway')
      expect(buildTracesContextWhere(ctx, { includeFilters: false })).not.toContain('gateway')
    })
  })

  describe('RED charts', () => {
    it('counts every span in all scope', async () => {
      runSQL.mockResolvedValue(recordsResponse(['time_bucket', 'metric_value'], []))
      await fetchRedTimeseries(fakeCtx('all'), 'rate')
      expect(sqlAt(0)).not.toContain('parent_span_id')
    })

    it('counts root spans only in root scope', async () => {
      runSQL.mockResolvedValue(recordsResponse(['time_bucket', 'metric_value'], []))
      await fetchRedTimeseries(fakeCtx('root'), 'rate')
      expect(sqlAt(0)).toContain('"parent_span_id" IS NULL')
    })
  })

  describe('fetchRootSpanList', () => {
    const LIST_COLUMNS = ['timestamp', 'trace_id', 'span_name']

    it('counts only roots whose trace matched, without applying the page cursor or live filters', async () => {
      const ctx = fakeCtx('all', [{ key: 'service_name', op: '=', value: 'db' }])
      runSQL
        .mockResolvedValueOnce(
          recordsResponse(
            ['trace_id', 'rank_value'],
            [
              ['a', 10],
              ['b', 5],
            ]
          )
        )
        .mockResolvedValueOnce(recordsResponse(LIST_COLUMNS, []))
        .mockResolvedValueOnce(recordsResponse(['count'], [['9007199254740993']]))
      const first = await fetchRootSpanList(ctx, { redMetric: 'errors', limit: 1 })
      expect(runSQL).toHaveBeenCalledTimes(2)
      ctx.query.unixTimeRange = () => [300, 400]
      ctx.query.filters.value = []
      const { signal } = new AbortController()
      expect(await first.fetchTotal?.(signal)).toBe('9007199254740993')
      const sql = sqlAt(2)
      const [roots, matches] = sql.split(' IN (SELECT ')
      expect(roots).toContain('SELECT COUNT(*)')
      expect(roots).toContain('"parent_span_id" IS NULL')
      expect(roots).not.toContain('db')
      expect(matches).toContain('db')
      expect(matches).toContain('STATUS_CODE_ERROR')
      expect(matches).not.toContain('parent_span_id')
      expect(sql.match(/FROM_UNIXTIME\(200\)/g)).toHaveLength(2)
      expect(sql).not.toMatch(/LIMIT|ORDER BY|HAVING/)
      expect(runSQL.mock.calls[2][2]).toEqual({ signal, suppressErrorToast: true })
    })

    it('freezes the window and retries the same nanosecond boundary with an ID tie-breaker', async () => {
      const ctx = fakeCtx('root')
      const ts = '1793781109794806001'
      runSQL
        .mockResolvedValueOnce(
          recordsResponse(LIST_COLUMNS, [
            [ts, "b'2"],
            [ts, 'a'],
          ])
        )
        .mockRejectedValueOnce(new Error('retry'))
        .mockResolvedValueOnce(recordsResponse(LIST_COLUMNS, [[ts, 'a']]))
      const first = await fetchRootSpanList(ctx, { limit: 1 })
      expect(first.rows.map((row) => row.trace_id)).toEqual(["b'2"])
      ctx.query.unixTimeRange = () => [300, 400]
      await expect(first.nextPage?.()).rejects.toThrow('retry')
      const last = await first.nextPage?.()
      expect(sqlAt(2)).toBe(sqlAt(1))
      expect(sqlAt(2)).toContain('FROM_UNIXTIME(200)')
      expect(sqlAt(2)).toContain(`"timestamp" = CAST(${ts} AS TIMESTAMP(9)) AND "trace_id" < 'b''2'`)
      expect(last?.rows[0].trace_id).toBe('a')
      expect(last?.nextPage).toBeUndefined()
      expect(last?.fetchTotal).toBeUndefined()
    })

    it('pages slow traces by duration, including null durations at the end', async () => {
      const fields = ['trace_id', 'duration_nano']
      runSQL
        .mockResolvedValueOnce(
          recordsResponse(fields, [
            ['c', 50],
            ['b', null],
          ])
        )
        .mockResolvedValueOnce(
          recordsResponse(fields, [
            ['b', null],
            ['a', null],
          ])
        )
        .mockResolvedValueOnce(recordsResponse(fields, [['a', null]]))
      const first = await fetchRootSpanList(fakeCtx('root'), { limit: 1, redMetric: 'duration' })
      const second = await first.nextPage?.()
      await second?.nextPage?.()
      expect(sqlAt(1)).toContain('"duration_nano" < 50')
      expect(sqlAt(1)).toContain('ORDER BY "duration_nano" DESC NULLS LAST, "trace_id" DESC')
      expect(sqlAt(2)).toContain(`"duration_nano" IS NULL AND "trace_id" < 'b'`)
    })

    it('uses the matched span ranking even when roots arrive out of order or are missing', async () => {
      const ids = ['trace_id', 'rank_value']
      runSQL
        .mockResolvedValueOnce(
          recordsResponse(ids, [
            ['b', 99],
            ['a', 98],
            ['missing', 90],
            ['c', 80],
          ])
        )
        .mockResolvedValueOnce(
          recordsResponse(LIST_COLUMNS, [
            [20, 'a'],
            [10, 'b'],
          ])
        )
        .mockResolvedValueOnce(recordsResponse(ids, [['c', 80]]))
        .mockResolvedValueOnce(recordsResponse(LIST_COLUMNS, [[1, 'c']]))
      const ctx = fakeCtx('all', [{ key: 'service_name', op: '=', value: 'db' }])
      const first = await fetchRootSpanList(ctx, { limit: 3, redMetric: 'duration' })
      expect(first.rows.map((row) => row.trace_id)).toEqual(['b', 'a'])
      const last = await first.nextPage?.()
      expect(sqlAt(2)).toContain('HAVING (MAX("duration_nano") < 90')
      expect(sqlAt(2)).toContain(`"trace_id" < 'missing'`)
      expect(sqlAt(3)).not.toContain('HAVING')
      expect(last?.rows[0].trace_id).toBe('c')
      expect(last?.nextPage).toBeUndefined()
    })

    it('runs a single root query in root scope, error predicate included', async () => {
      runSQL.mockResolvedValue(recordsResponse(LIST_COLUMNS, []))
      await fetchRootSpanList(fakeCtx('root'), { redMetric: 'errors' })

      expect(runSQL).toHaveBeenCalledTimes(1)
      expect(sqlAt(0)).toContain('"parent_span_id" IS NULL')
      expect(sqlAt(0)).toContain('STATUS_CODE_ERROR')
    })

    it('stays a single root query in all scope for Rate without chips', async () => {
      runSQL.mockResolvedValue(recordsResponse(LIST_COLUMNS, []))
      await fetchRootSpanList(fakeCtx('all'), { redMetric: 'rate' })

      expect(runSQL).toHaveBeenCalledTimes(1)
      expect(sqlAt(0)).toContain('"parent_span_id" IS NULL')
    })

    it('finds error traces by any span, then reads their root rows by id', async () => {
      runSQL
        .mockResolvedValueOnce(recordsResponse(['trace_id'], [['t-1'], ['t-2']]))
        .mockResolvedValueOnce(recordsResponse(LIST_COLUMNS, [[1, 't-1', 'GET /a']]))

      const result = await fetchRootSpanList(fakeCtx('all'), { redMetric: 'errors' })

      expect(runSQL).toHaveBeenCalledTimes(2)
      // Step 1: any span, error condition applied here, no root restriction.
      expect(sqlAt(0)).toContain('GROUP BY "trace_id"')
      expect(sqlAt(0)).toContain('STATUS_CODE_ERROR')
      expect(sqlAt(0)).not.toContain('parent_span_id')
      // Step 2: root rows of those traces; the error condition is not re-applied to the root.
      expect(sqlAt(1)).toContain('"parent_span_id" IS NULL')
      expect(sqlAt(1)).toContain(`"trace_id" IN ('t-1', 't-2')`)
      expect(sqlAt(1)).not.toContain('STATUS_CODE_ERROR')
      expect(result.rows).toHaveLength(1)
      expect(result.fetchTotal).toBeUndefined()
    })

    it('applies label chips to the trace lookup, not to the root rows', async () => {
      runSQL
        .mockResolvedValueOnce(recordsResponse(['trace_id'], [['t-9']]))
        .mockResolvedValueOnce(recordsResponse(LIST_COLUMNS, []))

      await fetchRootSpanList(fakeCtx('all', [{ key: 'service_name', op: '=', value: 'db-svc' }]), {
        redMetric: 'rate',
      })

      expect(runSQL).toHaveBeenCalledTimes(2)
      expect(sqlAt(0)).toContain('db-svc')
      expect(sqlAt(1)).not.toContain('db-svc')
      expect(sqlAt(1)).toContain(`"trace_id" IN ('t-9')`)
    })

    it('still queries root rows (to keep the column schema) when no trace matches', async () => {
      runSQL
        .mockResolvedValueOnce(recordsResponse(['trace_id'], []))
        .mockResolvedValueOnce(recordsResponse(LIST_COLUMNS, []))

      const result = await fetchRootSpanList(fakeCtx('all'), { redMetric: 'errors' })

      expect(sqlAt(1)).toContain('1 = 0')
      expect(result.columns.map((column) => column.name)).toEqual(LIST_COLUMNS)
    })

    it('returns an empty list when the trace lookup fails', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      runSQL.mockRejectedValueOnce(new Error('boom'))

      const result = await fetchRootSpanList(fakeCtx('all'), { redMetric: 'errors' })

      expect(result).toEqual({ rows: [], columns: [] })
      expect(runSQL).toHaveBeenCalledTimes(1)
      consoleError.mockRestore()
    })

    it('projects only the 8 default role columns without SELECT * on a 200+ column OTel schema', async () => {
      const otelCols = [
        'timestamp',
        'trace_id',
        'span_id',
        'parent_span_id',
        'service_name',
        'span_name',
        'duration_nano',
        'span_status_code',
        'span_kind',
        ...Array.from({ length: 200 }, (_, i) => `span_attributes.attr_${i}`),
      ]
      const ctx = fakeCtx('root')
      ctx.semantics.traces.columns.value = otelCols
      runSQL.mockResolvedValueOnce(recordsResponse(otelCols.slice(0, 9), []))

      await fetchRootSpanList(ctx)

      const sql = sqlAt(0)
      expect(sql).not.toMatch(/SELECT\s+\*/)
      expect(sql).toContain(
        'SELECT "timestamp", "trace_id", "span_id", "service_name", "span_name", "duration_nano", "span_status_code", "span_kind"'
      )
    })

    it('projects only existing columns and aliases custom role columns without duplicates', async () => {
      const ctx = fakeCtx('root')
      ctx.semantics.traces.columns.value = ['ts', 'tid', 'svc', 'op', 'dur', 'parent_span_id']
      ctx.semantics.traces.fieldMap.value = {
        time: 'ts',
        traceId: 'tid',
        service: 'svc',
        spanName: 'op',
        duration: 'dur',
        parentSpanId: 'parent_span_id',
      }
      runSQL.mockResolvedValueOnce(recordsResponse(['timestamp', 'trace_id'], []))

      await fetchRootSpanList(ctx)

      const selectLine = sqlAt(0).split('\n')[0]
      expect(selectLine).not.toMatch(/SELECT\s+\*/)
      expect(selectLine).toContain('"ts" AS "timestamp"')
      expect(selectLine).toContain('"tid" AS "trace_id"')
      expect(selectLine).toContain('"svc" AS "service_name"')
      expect(selectLine).toContain('"op" AS "span_name"')
      expect(selectLine).toContain('"dur" AS "duration_nano"')
      expect(selectLine).not.toContain('span_kind')
      expect(selectLine).not.toContain('span_status_code')
      expect(selectLine).not.toContain('span_id')
    })

    it('includes requested extra columns present in schema and ignores unknown ones', async () => {
      const ctx = fakeCtx('root')
      ctx.semantics.traces.columns.value = [
        'timestamp',
        'trace_id',
        'span_id',
        'service_name',
        'span_name',
        'duration_nano',
        'span_status_code',
        'span_kind',
        'span_attributes.http.method',
      ]
      runSQL.mockResolvedValueOnce(recordsResponse(['timestamp', 'trace_id'], []))

      await fetchRootSpanList(ctx, {
        columns: ['span_attributes.http.method', 'nonexistent_col', 'trace_id'],
      })

      const selectLine = sqlAt(0).split('\n')[0]
      expect(selectLine).toContain('"span_attributes.http.method"')
      expect(selectLine).not.toContain('nonexistent_col')
      expect(selectLine.match(/"trace_id"/g)).toHaveLength(1)
    })

    it('falls back to SELECT * when schema columns have not loaded yet', async () => {
      const ctx = fakeCtx('root')
      ctx.semantics.traces.columns.value = []
      runSQL.mockResolvedValueOnce(recordsResponse(LIST_COLUMNS, []))

      await fetchRootSpanList(ctx)

      expect(sqlAt(0)).toMatch(/^SELECT \*/)
    })
  })

  describe('rootSpanDefaultColumns & hasMissingColumns', () => {
    it('returns only role columns present in the schema', () => {
      const ctx = fakeCtx('root')
      ctx.semantics.traces.columns.value = ['timestamp', 'trace_id', 'span_name', 'span_attributes.http.method']
      expect(rootSpanDefaultColumns(ctx)).toEqual(['timestamp', 'trace_id', 'span_name'])
    })

    it('triggers reload only when an unfetched column is enabled, not when hiding or reordering', () => {
      const fetched = [{ name: 'timestamp' }, { name: 'trace_id' }, { name: 'service_name' }, { name: 'span_name' }]
      expect(hasMissingColumns(['service_name', 'span_name'], fetched)).toBe(false)
      expect(hasMissingColumns(['span_name', 'service_name'], fetched)).toBe(false)
      expect(hasMissingColumns(['service_name'], fetched)).toBe(false)
      expect(hasMissingColumns([], fetched)).toBe(false)
      expect(hasMissingColumns(['service_name', 'span_attributes.http.method'], fetched)).toBe(true)
    })

    it('handles undefined schema columns before bindTable without throwing', () => {
      const ctx = fakeCtx('root')
      ctx.semantics.traces.columns.value = undefined as unknown as string[]
      expect(rootSpanDefaultColumns(ctx)).toEqual([
        'timestamp',
        'trace_id',
        'span_id',
        'service_name',
        'span_name',
        'duration_nano',
        'span_status_code',
        'span_kind',
      ])
      expect(buildRootSpanSelectSql(ctx, 'timestamp')).toBe('*')
      expect(
        buildRootSpanPickerColumns(ctx, [{ name: 'timestamp', data_type: 'Timestamp', title: 'timestamp' }])
      ).toEqual([{ name: 'timestamp', data_type: 'Timestamp', title: 'timestamp' }])
    })

    it('keeps pickerColumns in deterministic schema order regardless of fetched order and enriches data_type', () => {
      const ctx = fakeCtx('root')
      ctx.semantics.traces.columns.value = ['timestamp', 'trace_id', 'service_name', 'attr_a', 'attr_b', 'attr_c']
      ctx.semantics.traces.columnTypes.value = { attr_a: 'String', attr_b: 'Int64', attr_c: 'String' }
      const fetched = [
        { name: 'attr_b', data_type: 'Int64', title: 'attr_b' },
        { name: 'attr_a', data_type: 'Utf8', title: 'attr_a' },
        { name: 'timestamp', data_type: 'TimestampNanosecond', title: 'timestamp' },
      ]

      const picker = buildRootSpanPickerColumns(ctx, fetched)
      expect(picker.map((c) => c.name)).toEqual(['timestamp', 'trace_id', 'service_name', 'attr_a', 'attr_b', 'attr_c'])
      expect(picker.find((c) => c.name === 'attr_a')?.data_type).toBe('Utf8')
      expect(picker.find((c) => c.name === 'timestamp')?.data_type).toBe('TimestampNanosecond')
      expect(picker.find((c) => c.name === 'attr_c')?.data_type).toBe('String')
    })

    it('includes canonical role aliases in pickerColumns for custom fieldMap before the first response', () => {
      const ctx = fakeCtx('root')
      ctx.semantics.traces.columns.value = ['ts', 'tid', 'svc', 'op', 'dur', 'attr_1']
      ctx.semantics.traces.columnTypes.value = { svc: 'String', op: 'String', dur: 'Int64', attr_1: 'String' }
      ctx.semantics.traces.fieldMap.value = {
        time: 'ts',
        traceId: 'tid',
        service: 'svc',
        spanName: 'op',
        duration: 'dur',
      }

      const picker = buildRootSpanPickerColumns(ctx, [])
      const names = picker.map((c) => c.name)
      expect(names.slice(0, 5)).toEqual(['timestamp', 'trace_id', 'service_name', 'span_name', 'duration_nano'])
      expect(names).toContain('attr_1')
      expect(picker.find((c) => c.name === 'duration_nano')?.data_type).toBe('Int64')
    })

    it('detects re-enabled columns missing from an in-flight query and returns null on SELECT * fallback', () => {
      const ctx = fakeCtx('root')
      ctx.semantics.traces.columns.value = ['timestamp', 'trace_id', 'service_name', 'attr_a', 'attr_b']
      const previousFetched = [
        { name: 'timestamp' },
        { name: 'trace_id' },
        { name: 'service_name' },
        { name: 'attr_a' },
      ]

      // User hides attr_a (no reload), refreshes (in-flight omits attr_a), then re-enables attr_a before response.
      const inFlight = rootSpanRequestedColumns(ctx, ['service_name', 'unknown_col'])
      expect(inFlight).toEqual([{ name: 'timestamp' }, { name: 'trace_id' }, { name: 'service_name' }])
      expect(hasMissingColumns(['service_name', 'attr_a'], inFlight ?? previousFetched)).toBe(true)
      expect(hasMissingColumns(['service_name'], inFlight ?? previousFetched)).toBe(false)

      // When schema has not loaded yet (SELECT * fallback), returns null so caller falls back to fetched columns.
      ctx.semantics.traces.columns.value = []
      expect(rootSpanRequestedColumns(ctx, ['attr_a'])).toBeNull()
    })
  })
})
