import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'

import { fetchTraceServices } from './traces'
import type { DrilldownContext } from '../context'

const runSQL = vi.fn()

vi.mock('@/api/editor', () => ({ default: { runSQL: (...args: unknown[]) => runSQL(...args) } }))
vi.mock('../signal-database', () => ({ boundSignalDatabase: () => 'public' }))

function fakeCtx(options?: {
  table?: string
  serviceCol?: string
  unixRange?: number[]
  cache?: Map<string, Promise<string[]>>
}): DrilldownContext {
  const unixRange = options?.unixRange ?? [100, 200]
  return {
    semantics: {
      traces: {
        table: ref(options?.table ?? 'opentelemetry_traces'),
        database: ref('public'),
        columns: ref(['timestamp', 'service_name']),
        columnTypes: ref({}),
        fieldMap: ref({
          time: 'timestamp',
          service: options?.serviceCol ?? 'service_name',
        }),
      },
      logs: { database: ref('public') },
    },
    connection: { databaseFor: () => 'public' },
    query: {
      unixTimeRange: () => unixRange,
      filters: ref([]),
      time: ref(30),
      rangeTime: ref([]),
    },
    ui: { spanScope: ref('root') },
    session: { traceLogs: { traceServices: options?.cache ?? new Map() } },
  } as unknown as DrilldownContext
}

function rowsResponse(rows: unknown[][]) {
  return {
    output: [
      {
        records: {
          schema: {
            column_schemas: [{ name: 'service_name', data_type: 'String' }],
          },
          rows,
        },
      },
    ],
  }
}

describe('fetchTraceServices', () => {
  beforeEach(() => {
    runSQL.mockReset()
  })

  it('reads from <traces_table>_services without a time-window scan when the services table exists', async () => {
    runSQL.mockResolvedValueOnce(rowsResponse([['checkout'], ['gateway']]))

    const services = await fetchTraceServices(fakeCtx())

    expect(services).toEqual(['checkout', 'gateway'])
    expect(runSQL).toHaveBeenCalledTimes(1)
    const [sql, db, config] = runSQL.mock.calls[0]
    expect(sql).toContain('SELECT DISTINCT "service_name"')
    expect(sql).toContain('FROM "opentelemetry_traces_services"')
    expect(sql).not.toContain('WHERE')
    expect(sql).not.toContain('FROM_UNIXTIME')
    expect(sql).toContain('ORDER BY 1')
    expect(sql).toContain('LIMIT 200')
    expect(db).toBe('public')
    expect(config).toEqual({ suppressErrorToast: true })
  })

  it('caches the services table result across changing time windows in the same session', async () => {
    const cache = new Map<string, Promise<string[]>>()
    runSQL.mockResolvedValueOnce(rowsResponse([['checkout'], ['gateway']]))

    const first = await fetchTraceServices(fakeCtx({ unixRange: [100, 200], cache }))
    const second = await fetchTraceServices(fakeCtx({ unixRange: [110, 210], cache }))

    expect(first).toEqual(['checkout', 'gateway'])
    expect(second).toEqual(['checkout', 'gateway'])
    expect(runSQL).toHaveBeenCalledTimes(1)
  })

  it('falls back to scanning the traces table when <traces_table>_services does not exist', async () => {
    runSQL
      .mockRejectedValueOnce(new Error('Table not found: opentelemetry_traces_services'))
      .mockResolvedValueOnce(rowsResponse([['billing'], ['payments']]))

    const services = await fetchTraceServices(fakeCtx({ unixRange: [100, 200] }))

    expect(services).toEqual(['billing', 'payments'])
    expect(runSQL).toHaveBeenCalledTimes(2)
    expect(String(runSQL.mock.calls[0][0])).toContain('FROM "opentelemetry_traces_services"')
    const fallbackSql = String(runSQL.mock.calls[1][0])
    expect(fallbackSql).toContain('FROM "opentelemetry_traces"')
    expect(fallbackSql).toContain('WHERE "timestamp" >= FROM_UNIXTIME(100) AND "timestamp" <= FROM_UNIXTIME(200)')
  })

  it('skips the services table when a custom service column is configured', async () => {
    runSQL.mockResolvedValueOnce(rowsResponse([['custom-svc']]))

    const services = await fetchTraceServices(fakeCtx({ serviceCol: 'app_name' }))

    expect(services).toEqual(['custom-svc'])
    expect(runSQL).toHaveBeenCalledTimes(1)
    const sql = String(runSQL.mock.calls[0][0])
    expect(sql).toContain('SELECT DISTINCT "app_name"')
    expect(sql).toContain('FROM "opentelemetry_traces"')
  })

  it('returns an empty array when tableName is empty', async () => {
    const services = await fetchTraceServices(fakeCtx({ table: '' }))

    expect(services).toEqual([])
    expect(runSQL).not.toHaveBeenCalled()
  })

  it('evicts cache and returns [] when both services table and fallback fail', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cache = new Map<string, Promise<string[]>>()
    runSQL.mockRejectedValue(new Error('connection refused'))

    const services = await fetchTraceServices(fakeCtx({ cache }))

    expect(services).toEqual([])
    expect(cache.size).toBe(0)
    errorSpy.mockRestore()
  })
})
