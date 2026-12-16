import { describe, expect, it } from 'vitest'
import recordsToCsv, { escapeCsvCell } from './records-to-csv'

describe('escapeCsvCell', () => {
  it('returns empty for nullish', () => {
    expect(escapeCsvCell(null)).toBe('')
    expect(escapeCsvCell(undefined)).toBe('')
  })

  it('quotes commas, quotes, and newlines', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"')
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""')
    expect(escapeCsvCell('a\nb')).toBe('"a\nb"')
  })

  it('stringifies numbers without quotes', () => {
    expect(escapeCsvCell(42)).toBe('42')
  })

  it('JSON-stringifies plain objects instead of String()', () => {
    expect(escapeCsvCell({ a: 1 })).toBe('"{""a"":1}"')
  })
})

describe('recordsToCsv', () => {
  it('writes header and row cells in schema order', () => {
    const csv = recordsToCsv({
      schema: {
        column_schemas: [
          { name: 'ts', data_type: 'TimestampMillisecond' },
          { name: 'host', data_type: 'String' },
        ],
      },
      rows: [
        [1, 'a'],
        [2, 'b,c'],
      ] as unknown as [][],
    })
    expect(csv).toBe('ts,host\n1,a\n2,"b,c"')
  })

  it('returns empty string without schema', () => {
    expect(recordsToCsv({ schema: { column_schemas: [] }, rows: [[1]] as unknown as [][] })).toBe('')
  })
})
