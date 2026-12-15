export type KeysetOrderDir = 'DESC' | 'ASC'
export const DEFAULT_SCROLL_PAGE_SIZE = 1000

const TIMESTAMP_PRECISIONS: Record<string, number> = { second: 0, millisecond: 3, microsecond: 6, nanosecond: 9 }

export function cursorLiteral(dataType: string, value: unknown): string {
  const type = dataType.toLowerCase()
  if (/^(string|varchar|text)$/.test(type) && typeof value === 'string') {
    return `'${value.replace(/'/g, "''")}'`
  }
  if (type === 'boolean' && typeof value === 'boolean') return String(value)
  const integer = typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value))
  if (integer && /^-?\d+$/.test(String(value))) {
    if (type.startsWith('timestamp')) {
      const precision = TIMESTAMP_PRECISIONS[type.slice('timestamp'.length)] ?? Number(/\((\d)\)/.exec(type)?.[1] ?? 3)
      return `CAST(${value} AS TIMESTAMP(${precision}))`
    }
    return String(value)
  }
  throw new Error(`Unsupported ${dataType} cursor value`)
}
