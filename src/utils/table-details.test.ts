import { describe, expect, it } from 'vitest'
import { parseTableDefinition, tableStatisticsSql } from './table-details'

describe('table details', () => {
  const identity = { database: 'app.db', table: 'cpu."load', columns: [] }

  it('quotes all parts of the aggregate query and omits time aggregates without an index', () => {
    expect(tableStatisticsSql(identity)).toBe('SELECT COUNT(*) FROM "app.db"."cpu.""load"')
    expect(tableStatisticsSql({ ...identity, timeIndex: 'at"ts' })).toBe(
      'SELECT COUNT(*), MIN("at""ts"), MAX("at""ts") FROM "app.db"."cpu.""load"'
    )
  })

  it('preserves ordered primary key identifiers and reads the TTL from table options', () => {
    const ddl = `CREATE TABLE "PRIMARY KEY (fake)" (
      "host)" STRING, "reg,ion" STRING,
      PRIMARY KEY ("host)", "reg,ion")
    ) ENGINE=mito WITH (
      'regions' = '4',
      'ttl' = '7days'
    );`
    expect(parseTableDefinition(ddl)).toEqual({ primaryKey: '"host)", "reg,ion"', ttl: '7days' })
  })

  it('ignores comments and literals when there is no primary key or TTL', () => {
    const def = parseTableDefinition("CREATE TABLE t (ts TIMESTAMP COMMENT 'PRIMARY KEY (ts)') /* WITH (ttl = '7d') */")
    expect(def.primaryKey).toBeFalsy()
    expect(def.ttl).toBeFalsy()
  })
})
