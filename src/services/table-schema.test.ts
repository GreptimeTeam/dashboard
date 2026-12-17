import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import editorAPI from '@/api/editor'
import type { RecordsType } from '@/store/modules/code-run/types'
import type { TableIdentity } from '@/types/table-schema'
import {
  StaleTableSchemaError,
  clearTableSchemaCache,
  getCachedTableSchema,
  invalidateDatabaseTableSchemas,
  invalidateTableSchema,
  loadTableSchema,
} from './table-schema'

vi.mock('@/api/editor', () => ({
  default: { runSQL: vi.fn() },
}))

const runSQL = vi.mocked(editorAPI.runSQL)

const identity: TableIdentity = { database: 'public', table: 'cpu.usage' }

function records(rows = [['ts', 'TimestampMillisecond', 'TIMESTAMP', 'NO']]): RecordsType {
  return {
    schema: {
      column_schemas: [
        { name: 'Column', data_type: 'String', semantic_type: '' },
        { name: 'Type', data_type: 'String', semantic_type: '' },
        { name: 'Semantic Type', data_type: 'String', semantic_type: '' },
        { name: 'Null', data_type: 'String', semantic_type: '' },
      ],
    },
    rows,
  } as unknown as RecordsType
}

function response(rows?: string[][]) {
  return { output: [{ records: records(rows) }] } as any
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('table schema service', () => {
  beforeEach(() => {
    runSQL.mockReset()
    clearTableSchemaCache()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads a raw catalog name with exact table quoting', async () => {
    runSQL.mockResolvedValue(response())
    const schema = await loadTableSchema(identity)
    expect(runSQL).toHaveBeenCalledWith('DESC "public"."cpu.usage"', 'public')
    expect(schema).toMatchObject({
      database: 'public',
      table: 'cpu.usage',
      timeIndex: 'ts',
      columns: [{ name: 'ts', semanticType: 'TIMESTAMP', nullable: false }],
    })
  })

  it('splits catalog-schema database names into three-part references', async () => {
    runSQL.mockResolvedValue(response())
    await loadTableSchema({ database: 'greptime-public', table: 'cpu.usage' })
    expect(runSQL).toHaveBeenCalledWith('DESC "greptime"."public"."cpu.usage"', 'greptime-public')
  })

  it('deduplicates concurrent loads and reuses the cache', async () => {
    const request = deferred<any>()
    runSQL.mockReturnValue(request.promise)
    const first = loadTableSchema(identity)
    const second = loadTableSchema(identity)
    expect(runSQL).toHaveBeenCalledTimes(1)
    request.resolve(response())
    const [schemaA, schemaB] = await Promise.all([first, second])
    expect(schemaA).toBe(schemaB)
    expect(getCachedTableSchema(identity)).toBe(schemaA)

    await loadTableSchema(identity)
    expect(runSQL).toHaveBeenCalledTimes(1)
  })

  it('does not cache failures, so a retry can succeed', async () => {
    runSQL.mockRejectedValueOnce(new Error('catalog unavailable'))
    await expect(loadTableSchema(identity)).rejects.toThrow('catalog unavailable')
    expect(getCachedTableSchema(identity)).toBeUndefined()

    runSQL.mockResolvedValueOnce(response())
    await expect(loadTableSchema(identity)).resolves.toMatchObject({ timeIndex: 'ts' })
    expect(runSQL).toHaveBeenCalledTimes(2)
  })

  it('does not cache an empty schema', async () => {
    runSQL.mockResolvedValue(response([]))
    await expect(loadTableSchema(identity)).rejects.toThrow('empty')
    expect(getCachedTableSchema(identity)).toBeUndefined()
  })

  it('discards an in-flight response after invalidation', async () => {
    const request = deferred<any>()
    runSQL.mockReturnValueOnce(request.promise)
    const first = loadTableSchema(identity)
    invalidateTableSchema(identity)
    request.resolve(response())
    await expect(first).rejects.toBeInstanceOf(StaleTableSchemaError)
    expect(getCachedTableSchema(identity)).toBeUndefined()
  })

  it('refresh starts a new request and makes the old one stale', async () => {
    const firstRequest = deferred<any>()
    const secondRequest = deferred<any>()
    runSQL.mockReturnValueOnce(firstRequest.promise).mockReturnValueOnce(secondRequest.promise)

    const first = loadTableSchema(identity)
    const second = loadTableSchema(identity, { forceRefresh: true })
    firstRequest.resolve(response())
    await expect(first).rejects.toBeInstanceOf(StaleTableSchemaError)
    secondRequest.resolve(response())
    await expect(second).resolves.toMatchObject({ table: 'cpu.usage' })
    expect(runSQL).toHaveBeenCalledTimes(2)
  })

  it('isolates databases and can invalidate one database', async () => {
    runSQL.mockResolvedValue(response())
    const other = { database: 'other', table: 'cpu.usage' }
    await loadTableSchema(identity)
    await loadTableSchema(other)
    invalidateDatabaseTableSchemas('public')
    expect(getCachedTableSchema(identity)).toBeUndefined()
    expect(getCachedTableSchema(other)).toBeDefined()
  })

  it('reuses the cache until it is explicitly invalidated', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    runSQL.mockResolvedValue(response())
    await loadTableSchema(identity)
    vi.advanceTimersByTime(24 * 60 * 60 * 1000)
    expect(getCachedTableSchema(identity)).toBeDefined()
    await loadTableSchema(identity)
    expect(runSQL).toHaveBeenCalledTimes(1)
  })
})
