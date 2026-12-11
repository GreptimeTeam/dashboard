import { describe, expect, it } from 'vitest'
import { extractFromTables, getSqlCompletionContext } from './sql-completion-context'

describe('extractFromTables', () => {
  it('reads FROM / JOIN targets and aliases', () => {
    const { fromTables, aliases } = extractFromTables('SELECT a FROM "public"."trades" t JOIN sensors s ON t.id = s.id')
    expect(fromTables).toEqual(['trades', 'sensors'])
    expect(aliases).toEqual({ t: 'trades', s: 'sensors' })
  })

  it('ignores WHERE as a false alias', () => {
    const { fromTables, aliases } = extractFromTables('SELECT * FROM trades WHERE price > 1')
    expect(fromTables).toEqual(['trades'])
    expect(aliases).toEqual({})
  })
})

describe('getSqlCompletionContext', () => {
  const posAt = (sql: string, mark = '|') => {
    const pos = sql.indexOf(mark)
    const doc = sql.replace(mark, '')
    return { doc, pos, ctx: getSqlCompletionContext(doc, pos) }
  }

  it('asks for tables after FROM', () => {
    const { ctx } = posAt('SELECT * FROM |')
    expect(ctx?.mode).toBe('tables')
  })

  it('asks for columns when FROM table is known (even after cursor)', () => {
    const { ctx } = posAt('SELECT | FROM trades')
    expect(ctx?.mode).toBe('columns')
    expect(ctx?.fromTables).toEqual(['trades'])
  })

  it('resolves alias qualifiers to the source table', () => {
    const { ctx } = posAt('SELECT t.pr| FROM trades t')
    expect(ctx?.mode).toBe('columns')
    expect(ctx?.qualifier).toBe('trades')
  })

  it('stays general for SELECT before any FROM', () => {
    const { ctx } = posAt('SELECT |')
    expect(ctx?.mode).toBe('general')
    expect(ctx?.fromTables).toEqual([])
  })
})
