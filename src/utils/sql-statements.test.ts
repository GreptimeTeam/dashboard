import { describe, expect, it } from 'vitest'
import {
  findExecutedSqlProvenance,
  findStatementAtPosition,
  findStatementsInSelection,
  parseSqlStatements,
} from './sql'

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

it('ignores selected comments and whitespace attached to the next statement', () => {
  const sql = 'SELECT 1; -- first\n /* second */ SELECT 2;'
  const statements = parseSqlStatements(sql)
  expect(findStatementsInSelection(statements, 0, sql.indexOf('SELECT 2')).map((item) => item.index)).toEqual([0])
  expect(findStatementsInSelection(statements, sql.indexOf('first'), sql.indexOf('second') + 2)).toEqual([])
})

it.each(['\n', '\r\n'])('keeps the cursor in a trailing comment on the preceding statement (%j)', (newline) => {
  const sql = `SELECT 1; -- 第一条查询; ${newline}SELECT 2;`
  const statements = parseSqlStatements(sql)
  expect(statements.map((s) => s.text)).toEqual(['SELECT 1;', 'SELECT 2;'])
  expect(findStatementAtPosition(statements, sql.indexOf('查询'))?.index).toBe(0)
  expect(findStatementAtPosition(statements, sql.indexOf(newline))?.index).toBe(0)
  expect(findStatementAtPosition(statements, sql.indexOf('SELECT 2'))?.index).toBe(1)
  expect(findStatementsInSelection(statements, sql.indexOf('--'), sql.indexOf(newline))).toEqual([])
})

it('keeps standalone leading comments with the following query', () => {
  const sql = 'SELECT 1;\n-- 第二条查询\nSELECT 2;'
  expect(findStatementAtPosition(parseSqlStatements(sql), sql.indexOf('第二'))?.index).toBe(1)
})

describe('findExecutedSqlProvenance', () => {
  it('maps URL SQL appended after existing editor text', () => {
    const doc = 'SELECT 0;\nSELECT 1;'
    const provenance = findExecutedSqlProvenance(doc, 'SELECT 1;')
    expect(provenance?.executedStatementIndexes).toEqual([1])
    expect(provenance?.sourceStatements[1].text).toBe('SELECT 1;')
    expect(doc.slice(provenance!.sourceStatements[1].start, provenance!.sourceStatements[1].end + 1)).toBe('SELECT 1;')
  })

  it('prefers the latest duplicate statement', () => {
    const doc = 'SELECT 1;\nSELECT 2;\nSELECT 1;'
    expect(findExecutedSqlProvenance(doc, 'SELECT 1;')?.executedStatementIndexes).toEqual([2])
  })

  it('maps a multi-statement URL SQL block in order', () => {
    const doc = 'SELECT 0;\nSELECT 1;\nSELECT 2;'
    expect(findExecutedSqlProvenance(doc, 'SELECT 1;\nSELECT 2;')?.executedStatementIndexes).toEqual([1, 2])
  })

  it('returns undefined when the editor no longer contains the URL SQL', () => {
    expect(findExecutedSqlProvenance('SELECT 1;', 'SELECT 2;')).toBeUndefined()
  })
})
