import { describe, expect, it } from 'vitest'
import {
  parseTable,
  parseTableSchema,
  parseTableRefForSql,
  parseTsColumnFromSql,
} from '@/views/dashboard/logs/query/until'
import {
  bareTableName,
  getTableRefForSql,
  primaryTableNameFromSql,
  quoteTableIdentity,
  schemaFromTableRef,
  sqlStringLiteral,
} from './sql'

describe('getTableRefForSql', () => {
  it('quotes bare table with database (builder / normalized code mode)', () => {
    expect(getTableRefForSql({ table: 'genai_conversations', database: 'public' })).toBe(
      '"public"."genai_conversations"'
    )
  })

  it('does not double-quote an already quoted schema.table when database is also set', () => {
    expect(
      getTableRefForSql({
        table: '"public"."genai_conversations"',
        database: 'public',
      })
    ).toBe('"public"."genai_conversations"')
  })

  it('quotes unquoted schema.table segments without prefixing database', () => {
    expect(getTableRefForSql({ table: 'public.genai_conversations', database: 'public' })).toBe(
      '"public"."genai_conversations"'
    )
  })

  it('splits catalog-schema database names into SQL identifiers', () => {
    expect(getTableRefForSql({ table: 'logs', database: 'greptime-public' })).toBe('"greptime"."public"."logs"')
    expect(getTableRefForSql({ table: 'logs', database: 'my-catalog-public' })).toBe('"my-catalog"."public"."logs"')
  })

  it('quotes a bare table when only table is provided', () => {
    expect(getTableRefForSql({ table: 'logs' })).toBe('"logs"')
  })

  it('escapes embedded quotes in bare identifiers', () => {
    expect(getTableRefForSql({ table: 'weird"name', database: 'db' })).toBe('"db"."weird""name"')
  })
})

describe('quoteTableIdentity', () => {
  it('keeps dots and keywords inside raw table names', () => {
    expect(quoteTableIdentity({ database: 'public', table: 'cpu.usage' })).toBe('"public"."cpu.usage"')
    expect(quoteTableIdentity({ database: 'my db', table: 'select' })).toBe('"my db"."select"')
  })

  it('expands a catalog-schema database in raw-table references', () => {
    expect(quoteTableIdentity({ database: 'greptime-public', table: 'cpu.usage' })).toBe(
      '"greptime"."public"."cpu.usage"'
    )
  })

  it('escapes embedded double quotes per identifier', () => {
    expect(quoteTableIdentity({ database: 'db"x', table: 'cpu"usage' })).toBe('"db""x"."cpu""usage"')
  })
})

describe('sqlStringLiteral', () => {
  it('escapes single quotes without touching SQL expressions', () => {
    expect(sqlStringLiteral("host's value")).toBe("'host''s value'")
    expect(sqlStringLiteral('15 minutes')).toBe("'15 minutes'")
  })
})

describe('primaryTableNameFromSql', () => {
  it('extracts bare name from qualified SELECT', () => {
    expect(
      primaryTableNameFromSql('SELECT * FROM "public"."container_blockio_io_service_bytes_recursive_total" LIMIT 100')
    ).toBe('container_blockio_io_service_bytes_recursive_total')
  })

  it('handles INSERT / UPDATE and ignores subqueries', () => {
    expect(primaryTableNameFromSql('INSERT INTO metrics VALUES (1)')).toBe('metrics')
    expect(primaryTableNameFromSql('UPDATE public.cpu SET v = 1')).toBe('cpu')
    expect(primaryTableNameFromSql('SELECT * FROM (SELECT 1) t')).toBe('')
  })
})

describe('bareTableName / schemaFromTableRef', () => {
  it('strips quoted schema.table', () => {
    expect(bareTableName('"public"."genai_conversations"')).toBe('genai_conversations')
    expect(schemaFromTableRef('"public"."genai_conversations"')).toBe('public')
  })

  it('derives the composite database name from a three-part reference', () => {
    expect(schemaFromTableRef('"greptime"."public"."logs"')).toBe('greptime-public')
  })

  it('handles unquoted schema.table', () => {
    expect(bareTableName('public.genai_conversations')).toBe('genai_conversations')
    expect(schemaFromTableRef('public.genai_conversations')).toBe('public')
  })

  it('handles a bare name', () => {
    expect(bareTableName('logs')).toBe('logs')
    expect(bareTableName('"logs"')).toBe('logs')
    expect(schemaFromTableRef('logs')).toBeUndefined()
  })
})

describe('parseTable family (code-mode state vs SQL FROM)', () => {
  const sql =
    'SELECT * FROM "public"."opentelemetry_traces" WHERE "parent_span_id" IS NULL ORDER BY "timestamp" DESC LIMIT 1000'

  it('parseTable returns bare name for queryState', () => {
    expect(parseTable(sql)).toBe('opentelemetry_traces')
  })

  it('maps a three-part FROM reference to its composite database', () => {
    const threePartSql = 'SELECT * FROM "greptime"."public"."logs"'
    expect(parseTableSchema(threePartSql)).toBe('greptime-public')
    expect(parseTable(threePartSql)).toBe('logs')
  })

  it('parseTableSchema returns schema for queryState.database', () => {
    expect(parseTableSchema(sql)).toBe('public')
  })

  it('parseTableRefForSql returns a ready FROM fragment', () => {
    expect(parseTableRefForSql(sql)).toBe('"public"."opentelemetry_traces"')
  })

  it('rebuilds COUNT/detail FROM without double quoting', () => {
    const table = parseTable(sql)
    const database = parseTableSchema(sql)
    expect(getTableRefForSql({ table, database })).toBe('"public"."opentelemetry_traces"')
  })
})

describe('parseTsColumnFromSql', () => {
  it('reads the column from $timestart/$timeend filters', () => {
    const sql =
      'SELECT * FROM "vtype_db"."metrics" WHERE "ts" <= $timeend AND "ts" >= $timestart ORDER BY "ts" DESC LIMIT 1000'
    expect(parseTsColumnFromSql(sql)).toBe('ts')
  })

  it('reads the column from now() bounds after placeholder substitution', () => {
    const sql = `SELECT * FROM "vtype_db"."metrics" WHERE "ts" <= now() AND "ts" >= now() - Interval '10m'`
    expect(parseTsColumnFromSql(sql)).toBe('ts')
  })

  it('falls back to ORDER BY when no time bounds are present', () => {
    expect(parseTsColumnFromSql('SELECT * FROM t ORDER BY "greptime_timestamp" DESC LIMIT 10')).toBe(
      'greptime_timestamp'
    )
  })

  it('does not prefer a schema-style timestamp name over the SQL filter column', () => {
    const sql = 'SELECT * FROM metrics WHERE "ts" <= $timeend AND "ts" >= $timestart'
    expect(parseTsColumnFromSql(sql)).toBe('ts')
  })
})
