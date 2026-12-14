import { describe, expect, it } from 'vitest'
import { parseSqlStatements } from './sql'

describe('parseSqlStatements offsets', () => {
  it('skips leading whitespace inside a statement span', () => {
    const sql = '\n\nSELECT 1;\n  SELECT 2;\n'
    const statements = parseSqlStatements(sql)

    expect(statements).toHaveLength(2)
    expect(statements[0].text).toBe('SELECT 1;')
    expect(sql.slice(statements[0].start, statements[0].end + 1)).toBe('SELECT 1;')
    expect(statements[1].text).toBe('SELECT 2;')
    expect(sql.slice(statements[1].start, statements[1].end + 1)).toBe('SELECT 2;')
  })

  it('keeps absolute offsets against the full editor document', () => {
    const sql = 'SELECT a;\nSELECT b'
    const statements = parseSqlStatements(sql)

    expect(statements[0].start).toBe(0)
    expect(statements[1].start).toBe(sql.indexOf('SELECT b'))
    expect(sql.slice(statements[1].start, statements[1].end + 1)).toBe('SELECT b')
  })
})
