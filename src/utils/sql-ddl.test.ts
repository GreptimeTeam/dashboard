import { describe, expect, it } from 'vitest'
import containsSchemaChange from './sql-ddl'

describe('containsSchemaChange', () => {
  it.each([
    'CREATE TABLE t (ts TIMESTAMP TIME INDEX)',
    'CREATE OR REPLACE TABLE t (ts TIMESTAMP TIME INDEX)',
    'ALTER TABLE t ADD COLUMN c STRING',
    'DROP VIEW v',
    'RENAME TABLE a TO b',
    'TRUNCATE TABLE t',
    '-- comment\n/* block */ ALTER TABLE t ADD COLUMN c STRING',
  ])('detects DDL: %s', (sql) => {
    expect(containsSchemaChange(sql)).toBe(true)
  })

  it.each([
    "SELECT 'ALTER TABLE cpu'",
    '-- CREATE TABLE fake\nSELECT 1',
    'SELECT 1 /* DROP TABLE x */',
    'SHOW CREATE TABLE cpu',
    'EXPLAIN SELECT * FROM t',
    'INSERT INTO t VALUES (1)',
  ])('ignores non-DDL or DDL-like text: %s', (sql) => {
    expect(containsSchemaChange(sql)).toBe(false)
  })

  it('detects a DDL later in a batch', () => {
    expect(containsSchemaChange('SELECT 1; ALTER TABLE t ADD COLUMN c STRING; SELECT 2')).toBe(true)
  })
})
