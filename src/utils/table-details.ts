import type { TableSchema } from '@/types/table-schema'
import { quoteIdent, quoteTableIdentity } from './sql'
import { maskSqlLiterals } from './sql-top-level'

export function tableStatisticsSql(schema: TableSchema) {
  const time = schema.timeIndex && quoteIdent(schema.timeIndex)
  const range = time ? `, MIN(${time}), MAX(${time})` : ''
  return `SELECT COUNT(*)${range} FROM ${quoteTableIdentity(schema)}`
}

// Read the explicit constraint in SHOW CREATE TABLE, preserving key order and quoting.
export function parseTableDefinition(ddl: string) {
  const masked = maskSqlLiterals(ddl)
  const key = /\bPRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(masked)
  const primaryKey = key && ddl.slice(key.index + key[0].indexOf('(') + 1, key.index + key[0].length - 1).trim()
  const options = /\bWITH\s*\(/i.exec(masked)
  const ttl =
    options && /(?:^|,)\s*['"]?ttl['"]?\s*=\s*'([^']+)'/i.exec(ddl.slice(options.index + options[0].length))?.[1]
  return { primaryKey, ttl }
}
