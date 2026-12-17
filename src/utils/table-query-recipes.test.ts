import { describe, expect, it } from 'vitest'
import type { TableSchema } from '@/types/table-schema'
import { parseTimePagingSelect } from './table-query-paging'
import { generateTableQueryRecipe, getColumnQueryRecipes, getTableQueryRecipes } from './table-query-recipes'

const schema: TableSchema = {
  database: 'public',
  table: 'cpu.metrics',
  timeIndex: 'ts',
  columns: [
    { name: 'ts', dataType: 'TimestampMillisecond', semanticType: 'TIMESTAMP', nullable: false },
    { name: 'host', dataType: 'String', semanticType: 'TAG', nullable: true },
    { name: 'cpu', dataType: 'Float64', semanticType: 'FIELD', nullable: true },
    { name: 'msg', dataType: 'String', semanticType: 'FIELD', nullable: true },
    { name: 'ok', dataType: 'Boolean', semanticType: 'FIELD', nullable: true },
  ],
}

function generate(id: string, value?: TableSchema, column?: string) {
  const result = generateTableQueryRecipe(id, value ?? schema, column)
  if (!result) throw new Error(`No query for ${id}`)
  return result
}

function pagingOf(sql: string) {
  return parseTimePagingSelect(sql)?.ordering
}

function selectionOf(result: ReturnType<typeof generate>) {
  if (!result.selection) throw new Error('No selection')
  return result.selection
}

function selected(result: ReturnType<typeof generate>) {
  const selection = selectionOf(result)
  return result.sql.slice(selection.from, selection.to)
}

describe('table query recipes', () => {
  it('offers table recipes from the time index and keeps the quoted raw table name', () => {
    expect(getTableQueryRecipes(schema).map(({ id }) => id)).toEqual([
      'table.browse',
      'table.recent15m',
      'table.count15m',
    ])
    const browse = generate('table.browse')
    expect(browse.sql).toBe('SELECT * FROM "public"."cpu.metrics" ORDER BY "ts" DESC;')
    expect(browse.paging).toBe('time')
    expect(pagingOf(browse.sql)).toHaveLength(1)
  })

  it('qualifies catalog-schema database names consistently', () => {
    const composite = { ...schema, database: 'greptime-public' }
    expect(generate('table.browse', composite).sql).toBe(
      'SELECT * FROM "greptime"."public"."cpu.metrics" ORDER BY "ts" DESC;'
    )
  })

  it('defers limits to the executor for tables without a time index', () => {
    const noTime: TableSchema = { ...schema, timeIndex: undefined }
    expect(getTableQueryRecipes(noTime).map(({ id }) => id)).toEqual(['table.browse', 'table.count'])
    const browse = generate('table.browse', noTime)
    expect(browse.sql).toBe('SELECT * FROM "public"."cpu.metrics";')
    expect(browse.paging).toBe('preview')
    expect(generate('table.count', noTime).paging).toBe('scalar')
  })

  it('generates time-windowed table queries and counts', () => {
    const recent = generate('table.recent15m')
    expect(recent.sql).toContain('WHERE "ts" >= NOW() - INTERVAL \'15 minutes\'')
    expect(recent.sql).toContain('ORDER BY "ts" DESC')
    expect(recent.paging).toBe('time')
    expect(pagingOf(recent.sql)).toHaveLength(1)

    const count = generate('table.count15m')
    expect(count.sql).toBe(
      'SELECT COUNT(*) FROM "public"."cpu.metrics" WHERE "ts" >= NOW() - INTERVAL \'15 minutes\' AND "ts" <= NOW();'
    )
    expect(count.paging).toBe('scalar')
  })

  it('generates timestamp presets and selects the editable interval', () => {
    const now = Date.parse('2026-12-17T10:00:00Z')
    const range = generateTableQueryRecipe('timestamp.range', schema, 'ts', now)
    if (!range) throw new Error('Missing custom time range')
    expect(range.sql).toBe(
      `SELECT * FROM "public"."cpu.metrics" WHERE "ts" >= '2026-12-17T09:00:00.000Z' AND "ts" <= '2026-12-17T10:00:00.000Z' ORDER BY "ts" DESC;`
    )
    expect(selected(range)).toBe('2026-12-17T09:00:00.000Z')
    expect(range.paging).toBe('time')
    expect(pagingOf(range.sql)).toHaveLength(1)

    const recent = generate('timestamp.recent1h', schema, 'ts')
    expect(recent.sql).toContain("INTERVAL '1 hour'")
    expect(recent.paging).toBe('time')
  })

  it('leaves the cursor inside a quoted TAG value and stays time-pageable', () => {
    const result = generate('tag.filter', schema, 'host')
    expect(result.sql).toBe('SELECT * FROM "public"."cpu.metrics" WHERE "host" = \'\' ORDER BY "ts" DESC;')
    expect(result.paging).toBe('time')
    const selection = selectionOf(result)
    expect(result.sql.slice(selection.from - 1, selection.to + 1)).toBe("''")
    expect(selection.from).toBe(selection.to)
    expect(pagingOf(result.sql)).toHaveLength(1)
  })

  it('projects and orders grouped TAG counts with a default window', () => {
    const result = generate('tag.group15m', schema, 'host')
    expect(result.sql).toBe(
      'SELECT "host", COUNT(*) AS "count" FROM "public"."cpu.metrics" WHERE "ts" >= NOW() - INTERVAL \'15 minutes\' AND "ts" <= NOW() GROUP BY "host" ORDER BY "count" DESC LIMIT 100;'
    )
    expect(result.paging).toBe('bounded')
    expect(result.sql).toContain('"host", COUNT(*) AS "count"')
  })

  it('drops the time window for tables without a time index', () => {
    const noTime: TableSchema = { ...schema, timeIndex: undefined }
    expect(getColumnQueryRecipes(noTime, 'host').map(({ id }) => id)).toEqual([
      'tag.group',
      'tag.distinct',
      'column.query',
      'tag.filter',
    ])
    const group = generate('tag.group', noTime, 'host')
    expect(group.sql).toContain('FROM "public"."cpu.metrics" GROUP BY "host"')
    expect(group.sql).not.toContain('INTERVAL')
    expect(group.paging).toBe('bounded')

    const filter = generate('tag.filter', noTime, 'host')
    expect(filter.sql).toBe('SELECT * FROM "public"."cpu.metrics" WHERE "host" = \'\';')
    expect(filter.paging).toBe('preview')
  })

  it('offers numeric, string and boolean column recipes by type', () => {
    expect(getColumnQueryRecipes(schema, 'host').map(({ id }) => id)).toEqual([
      'tag.group15m',
      'tag.distinct15m',
      'column.query',
      'tag.filter',
    ])
    expect(getColumnQueryRecipes(schema, 'cpu').map(({ id }) => id)).toEqual([
      'number.avg15m',
      'number.max15m',
      'number.min15m',
      'column.query',
      'number.filter',
    ])
    expect(getColumnQueryRecipes(schema, 'msg').map(({ id }) => id)).toEqual([
      'column.query',
      'string.like',
      'string.filter',
    ])
    expect(getColumnQueryRecipes(schema, 'ok').map(({ id }) => id)).toEqual([
      'boolean.true',
      'boolean.false',
      'column.query',
    ])

    const numeric = generate('number.filter', schema, 'cpu')
    expect(numeric.sql).toBe('SELECT * FROM "public"."cpu.metrics" WHERE "cpu" > 0 ORDER BY "ts" DESC;')
    expect(selected(numeric)).toBe('0')
    expect(numeric.paging).toBe('time')

    const like = generate('string.like', schema, 'msg')
    expect(like.sql).toContain("LIKE '%%'")
    const { from, to } = selectionOf(like)
    expect(from).toBe(to)
    expect(`${like.sql.slice(0, from)}error${like.sql.slice(to)}`).toContain("LIKE '%error%'")

    const truthy = generate('boolean.true', schema, 'ok')
    expect(truthy.sql).toContain('= TRUE')
    expect(selected(truthy)).toBe('TRUE')
  })

  it('keeps every time-windowed detail recipe compatible with Table Query paging', () => {
    const cases: Array<[string, string?]> = [
      ['table.browse'],
      ['table.recent15m'],
      ['timestamp.recent15m', 'ts'],
      ['timestamp.recent1h', 'ts'],
      ['timestamp.range', 'ts'],
      ['tag.filter', 'host'],
      ['number.filter', 'cpu'],
      ['string.filter', 'msg'],
      ['string.like', 'msg'],
      ['boolean.true', 'ok'],
      ['boolean.false', 'ok'],
    ]
    cases.forEach(([id, column]) => {
      const result = generate(id, schema, column)
      expect(result.paging, id).toBe('time')
      expect(parseTimePagingSelect(result.sql), id).not.toBeNull()
    })
  })

  it('keeps aggregates scalar and gives them the default window when available', () => {
    ;['number.avg15m', 'number.max15m', 'number.min15m'].forEach((id) => {
      const result = generate(id, schema, 'cpu')
      expect(result.paging).toBe('scalar')
      expect(result.sql).toContain('WHERE "ts" >= NOW() - INTERVAL \'15 minutes\'')
      expect(result.sql).not.toMatch(/\bLIMIT\b/)
    })
    const globalAvg = generate('number.avg', { ...schema, timeIndex: undefined }, 'cpu')
    expect(globalAvg.sql).toBe('SELECT AVG("cpu") FROM "public"."cpu.metrics";')
  })

  it('explicitly selects the time index once for server-side paging', () => {
    const result = generate('column.query', schema, 'cpu')
    expect(result.sql).toBe('SELECT "cpu", "ts" FROM "public"."cpu.metrics" ORDER BY "ts" DESC;')
    expect(result.paging).toBe('time')
    expect(pagingOf(result.sql)).toHaveLength(1)
    const time = generate('column.query', schema, 'ts')
    expect(time.sql).toBe('SELECT "ts" FROM "public"."cpu.metrics" ORDER BY "ts" DESC;')
    expect(pagingOf(time.sql)).toHaveLength(1)
    const noTime = generate('column.query', { ...schema, timeIndex: undefined }, 'cpu')
    expect(noTime.sql).toBe('SELECT "cpu" FROM "public"."cpu.metrics";')
  })

  it('bounds every relative time window at the current time', () => {
    const table = getTableQueryRecipes(schema).map(({ id }) => generate(id))
    const columns = schema.columns.flatMap(({ name }) =>
      getColumnQueryRecipes(schema, name).map(({ id }) => generate(id, schema, name))
    )
    ;[...table, ...columns].forEach(({ sql }) => {
      if (sql.includes('INTERVAL')) expect(sql).toContain('AND "ts" <= NOW()')
    })
    expect(parseTimePagingSelect(generate('table.recent15m').sql)?.clockRanges).toHaveLength(2)
  })

  it.each(['UInt32', 'Boolean', 'String'])('uses typed equality on a %s TAG', (dataType) => {
    const value = { ...schema, columns: [{ ...schema.columns[1], dataType }] }
    const result = generate('tag.filter', value, 'host')
    const expected = { UInt32: '0', Boolean: 'TRUE', String: '' }[dataType]
    expect(selected(result)).toBe(expected)
    expect(result.sql).toContain(`"host" = ${expected || "''"} ORDER BY`)
  })

  it.each(['Json', 'Binary', 'Vector(3)', 'Interval', 'List<Int64>', 'Unknown'])(
    'only projects %s columns',
    (dataType) => {
      const value = { ...schema, columns: [{ ...schema.columns[3], dataType }] }
      expect(getColumnQueryRecipes(value, 'msg').map(({ id }) => id)).toEqual(['column.query'])
      expect(generateTableQueryRecipe('string.like', value, 'msg')).toBeNull()
    }
  )

  it('uses distinct output names for a TAG named count', () => {
    const value = { ...schema, columns: [{ ...schema.columns[1], name: 'count' }] }
    const result = generate('tag.group15m', value, 'count')
    expect(result.sql).toContain('"count", COUNT(*) AS "row_count"')
    expect(result.sql).toContain('ORDER BY "row_count" DESC LIMIT 100')
  })

  it.each([undefined, 'ts'])('allows paging on non-index timestamp filters with time index %s', (timeIndex) => {
    const value = {
      ...schema,
      timeIndex,
      columns: [...schema.columns, { name: 'created', dataType: 'TimestampSecond', nullable: true }],
    }
    const ids = getColumnQueryRecipes(value, 'created').map(({ id }) => id)
    expect(ids).toEqual(['timestamp.recent15m', 'timestamp.recent1h', 'timestamp.range', 'column.query'])
    ids.slice(0, -1).forEach((id) => {
      const result = generate(id, value, 'created')
      expect(result.sql).toContain('WHERE "created" >=')
      expect(result.sql).toContain('ORDER BY "created" DESC;')
      expect(result.paging).toBe('time')
    })
  })

  it('returns no query for an unknown recipe', () => {
    expect(generateTableQueryRecipe('unknown', schema, 'cpu')).toBeNull()
  })
})
