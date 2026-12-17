import { parseSqlStatements } from './sql'
import { maskSqlLiterals } from './sql-top-level'

const SCHEMA_DDL_HEAD = /^(?:CREATE|ALTER|DROP|RENAME|TRUNCATE)\b/i

/**
 * Detect schema-changing statements from statement heads, with literals and
 * comments masked. Used to invalidate schema caches even when another statement
 * in the same run fails or when the UI's command parser does not recognize it.
 */
export default function containsSchemaChange(sql: string): boolean {
  return parseSqlStatements(sql).some(({ text }) => SCHEMA_DDL_HEAD.test(maskSqlLiterals(text).trimStart()))
}
