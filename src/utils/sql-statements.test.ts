import { describe, expect, it } from 'vitest'
import { findStatementAtPosition, findStatementsInSelection, parseSqlStatements } from './sql'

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

  it('keeps comment markers and delimiters inside SQL strings', () => {
    const sql = "SELECT 'a--b;/*c*/'; /* nested /* ; */ comment */ SELECT $$x;y$$; -- trailing"
    expect(parseSqlStatements(sql).map(({ text }) => text)).toEqual([
      "SELECT 'a--b;/*c*/';",
      '/* nested /* ; */ comment */ SELECT $$x;y$$;',
    ])
  })

  it('keeps absolute offsets against the full editor document', () => {
    const sql = 'SELECT a;\nSELECT b'
    const statements = parseSqlStatements(sql)

    expect(statements[0].start).toBe(0)
    expect(statements[1].start).toBe(sql.indexOf('SELECT b'))
    expect(sql.slice(statements[1].start, statements[1].end + 1)).toBe('SELECT b')
  })
})

describe('findStatementAtPosition with trimmed spans', () => {
  const sql = '\nSELECT 1;\n\n  SELECT 2;\n'
  const statements = parseSqlStatements(sql)

  it('assigns leading whitespace to the upcoming statement', () => {
    const beforeSecond = sql.indexOf('SELECT 2') - 1
    expect(findStatementAtPosition(statements, beforeSecond)?.index).toBe(1)
    expect(findStatementAtPosition(statements, 0)?.index).toBe(0)
  })

  it('still assigns trailing whitespace after the last statement to it', () => {
    expect(findStatementAtPosition(statements, sql.length - 1)?.index).toBe(1)
  })
})

describe('findStatementsInSelection', () => {
  const sql = 'SELECT 1;\n  SELECT 2;\nSELECT 3;'
  const statements = parseSqlStatements(sql)

  it('returns every statement touched by a multi-statement selection', () => {
    const selected = findStatementsInSelection(statements, 0, sql.indexOf('SELECT 3') + 2)
    expect(selected.map(({ index }) => index)).toEqual([0, 1, 2])
  })

  it('keeps a one-statement selection when it partially covers one statement', () => {
    const from = sql.indexOf('SELECT 2')
    const selected = findStatementsInSelection(statements, from, from + 3)
    expect(selected.map(({ index }) => index)).toEqual([1])
  })

  it('returns none for a whitespace-only selection', () => {
    const from = sql.indexOf('SELECT 2') - 2
    const to = sql.indexOf('SELECT 2') - 1
    expect(findStatementsInSelection(statements, from, to)).toEqual([])
  })
})
