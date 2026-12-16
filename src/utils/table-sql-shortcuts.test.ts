import { describe, expect, it } from 'vitest'
import { isUnboundedSelect, parseTimePagingSelect } from './table-query-paging'
import { buildTableShortcutSql } from './table-sql-shortcuts'

const table = { table: 'cpu', database: 'public' }

function build(type: string, extra: Partial<Parameters<typeof buildTableShortcutSql>[0]> = {}) {
  return buildTableShortcutSql({
    type,
    table: table.table,
    database: table.database,
    timeIndexName: 'ts',
    columnName: 'host',
    ...extra,
  })
}

describe('table sidebar SQL shortcuts', () => {
  it('generates a Table Query SELECT that time-keyset paging can own', () => {
    const { code, cursorBack } = build('select*100')
    expect(code).toBe('SELECT * FROM "public"."cpu" ORDER BY "ts" DESC;')
    expect(cursorBack).toBe(0)
    expect(isUnboundedSelect(code)).toBe(true)
    expect(parseTimePagingSelect(code)?.ordering).toHaveLength(1)
  })

  it.each([undefined, '', '%TIMESTAMP%'])(
    'bounds table and timestamp queries when the time index is unknown (%s)',
    (timeIndexName) => {
      const tableQuery = build('select*100', { timeIndexName })
      expect(tableQuery.code).toBe('SELECT * FROM "public"."cpu" LIMIT 100;')
      expect(isUnboundedSelect(tableQuery.code)).toBe(false)
      expect(parseTimePagingSelect(tableQuery.code)).toBeNull()

      expect(build('where<', { timeIndexName }).code).toBe('SELECT * FROM "public"."cpu" WHERE "host" <  LIMIT 100;')
    }
  )

  it('projects the grouping key in count-by queries', () => {
    expect(build('count').code).toBe('SELECT "host", count(*) AS count FROM "public"."cpu" GROUP BY "host";')
  })

  it('quotes table, database, time-index and column identifiers', () => {
    expect(
      build('count', {
        table: 'weird"table',
        database: 'db',
        timeIndexName: 'ts"x',
        columnName: 'tag"x',
      }).code
    ).toBe('SELECT "tag""x", count(*) AS count FROM "db"."weird""table" GROUP BY "tag""x";')
  })

  it('keeps the filter value slot and places the cursor before the closing clauses', () => {
    const tag = build('where=')
    const tagPrefix = 'SELECT * FROM "public"."cpu" WHERE "host" = '
    const tagTail = ' ORDER BY "ts" DESC;'
    expect(tag.code).toBe(`${tagPrefix}${tagTail}`)
    expect(tag.code.length - tag.cursorBack).toBe(tagPrefix.length)

    const timestamp = build('where<')
    const timestampPrefix = 'SELECT * FROM "public"."cpu" WHERE "ts" < '
    const timestampTail = ' ORDER BY "ts" DESC;'
    expect(timestamp.code).toBe(`${timestampPrefix}${timestampTail}`)
    expect(timestamp.code.length - timestamp.cursorBack).toBe(timestampPrefix.length)
  })

  it('generates bounded column and aggregate shortcuts', () => {
    expect(build('select100').code).toBe('SELECT "host" FROM "public"."cpu" ORDER BY "ts" DESC LIMIT 100;')
    expect(build('max').code).toBe('SELECT max("host") FROM "public"."cpu";')
    expect(build('min').code).toBe('SELECT min("host") FROM "public"."cpu";')
  })

  it('falls back to no query for an unknown shortcut', () => {
    expect(build('drop-everything')).toEqual({ code: '', cursorBack: 0 })
  })
})
