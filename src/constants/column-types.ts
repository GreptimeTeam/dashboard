/** Shared column data-type groups (moved out of views/dashboard/config for layering). */

export const numberTypes = [
  'Int8',
  'Int16',
  'Int32',
  'Int64',
  'UInt8',
  'UInt16',
  'UInt32',
  'UInt64',
  'Float32',
  'Float64',
  // 'Decimal',
]

export const dateTypes = [
  'Date',
  'DateTime',
  'TimestampSecond',
  'TimestampMillisecond',
  'TimestampMicrosecond',
  'TimestampNanosecond',
]

export const timestampTypes = ['TimestampSecond', 'TimestampMillisecond', 'TimestampMicrosecond', 'TimestampNanosecond']

/** Semantic column roles, including the legacy names returned by old catalogs. */
export const SEMANTIC_TYPE_MAP: { [key: string]: string } = {
  'FIELD': 'FIELD',
  'TAG': 'TAG',
  'PRIMARY KEY': 'TAG',
  'TIMESTAMP': 'TIMESTAMP',
  'TIME INDEX': 'TIMESTAMP',
}
