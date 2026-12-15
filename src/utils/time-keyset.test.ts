import { expect, it } from 'vitest'
import { cursorLiteral } from './time-keyset'

it.each([
  ['TimestampSecond', 0],
  ['TimestampMillisecond', 3],
  ['TimestampMicrosecond', 6],
  ['TimestampNanosecond', 9],
])('keeps the precision of %s', (type, precision) => {
  expect(cursorLiteral(type, '1700000000000000001')).toBe(`CAST(1700000000000000001 AS TIMESTAMP(${precision}))`)
})
it('preserves numeric-looking strings and escapes quotes', () => {
  expect(cursorLiteral('String', '007')).toBe("'007'")
  expect(cursorLiteral('String', "a'b")).toBe("'a''b'")
})
it('rejects values with lost integer precision', () => {
  expect(() => cursorLiteral('TimestampNanosecond', Number.MAX_SAFE_INTEGER + 1)).toThrow()
})
it('preserves signed and unsigned integer values', () => {
  expect(cursorLiteral('Int64', -1)).toBe('-1')
  expect(cursorLiteral('UInt64', '18446744073709551615')).toBe('18446744073709551615')
})
it('supports boolean sort keys', () => {
  expect(cursorLiteral('Boolean', false)).toBe('false')
})
