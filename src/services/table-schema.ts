import editorAPI from '@/api/editor'
import type { TableIdentity, TableSchema } from '@/types/table-schema'
import { createTableSchema, parseDescColumns } from '@/utils/table-schema'
import { quoteTableIdentity } from '@/utils/sql'

export const TABLE_SCHEMA_TTL_MS = 30_000

export class StaleTableSchemaError extends Error {
  constructor() {
    super('The table schema request was superseded')
    this.name = 'StaleTableSchemaError'
  }
}

type CacheEntry = {
  schema: TableSchema
  expiresAt: number
  version: string
}

type PendingEntry = {
  promise: Promise<TableSchema>
  version: string
}

const cache = new Map<string, CacheEntry>()
const pending = new Map<string, PendingEntry>()
const keyVersions = new Map<string, number>()
let globalVersion = 0

function keyOf(identity: TableIdentity): string {
  return JSON.stringify([identity.database, identity.table])
}

function versionOf(key: string): string {
  return `${globalVersion}:${keyVersions.get(key) ?? 0}`
}

function bumpKeyVersion(key: string) {
  keyVersions.set(key, (keyVersions.get(key) ?? 0) + 1)
  cache.delete(key)
  pending.delete(key)
}

/** Cached schema for synchronous previews; expired entries are ignored. */
export function getCachedTableSchema(identity: TableIdentity): TableSchema | undefined {
  const key = keyOf(identity)
  const entry = cache.get(key)
  if (!entry) return undefined
  if (entry.version !== versionOf(key) || entry.expiresAt <= Date.now()) {
    if (entry.version === versionOf(key)) cache.delete(key)
    return undefined
  }
  return entry.schema
}

type LoadOptions = {
  /** Discard a cached/loading result so the next result is current. */
  forceRefresh?: boolean
}

/**
 * Load a table's raw schema. Concurrent calls for the same database/table
 * share one request; failures are never cached, so a later call can retry.
 */
export function loadTableSchema(identity: TableIdentity, options: LoadOptions = {}): Promise<TableSchema> {
  const key = keyOf(identity)
  if (options.forceRefresh) bumpKeyVersion(key)

  const version = versionOf(key)
  if (!options.forceRefresh) {
    const cached = cache.get(key)
    if (cached && cached.version === version && cached.expiresAt > Date.now()) {
      return Promise.resolve(cached.schema)
    }
    const active = pending.get(key)
    if (active && active.version === version) return active.promise
  }

  const promise = (async () => {
    try {
      const response = await editorAPI.runSQL(`DESC ${quoteTableIdentity(identity)}`, identity.database)
      const records = response.output?.[0]?.records
      const columns = parseDescColumns(records)
      if (!columns.length) throw new Error('The table schema is empty')
      const schema = createTableSchema(identity, columns)
      if (versionOf(key) !== version) throw new StaleTableSchemaError()
      cache.set(key, { schema, expiresAt: Date.now() + TABLE_SCHEMA_TTL_MS, version })
      return schema
    } finally {
      const active = pending.get(key)
      if (active?.version === version) pending.delete(key)
    }
  })()

  pending.set(key, { promise, version })
  return promise
}

/** Drop one table's cached/loading schema; an in-flight response is discarded. */
export function invalidateTableSchema(identity: TableIdentity) {
  bumpKeyVersion(keyOf(identity))
}

/** Drop every cached/loading schema in a database (refresh, DDL, DB switch). */
export function invalidateDatabaseTableSchemas(database: string) {
  const prefix = JSON.stringify([database]).slice(0, -1)
  const keys = new Set([...cache.keys(), ...pending.keys()])
  keys.forEach((key) => {
    if (key.startsWith(prefix)) bumpKeyVersion(key)
  })
}

/** Drop all schema state and make any in-flight response stale. */
export function clearTableSchemaCache() {
  globalVersion += 1
  cache.clear()
  pending.clear()
  keyVersions.clear()
}
