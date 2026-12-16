import type { RecordsType } from '@/store/modules/code-run/types'
import getCellString from '@/components/data-grid/utils/cell-text'

/** RFC4180-ish cell escape: quote when needed; double embedded quotes. */
export function escapeCsvCell(value: unknown): string {
  // Objects (JSON columns, nested maps) throw on String(value); use display stringify.
  const text = getCellString(value)
  if (!text) {
    return ''
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

/**
 * Serialize already-loaded query records to CSV (header + rows).
 * Used for Table Query export so scroll-paging results do not re-run full SQL.
 */
export default function recordsToCsv(records: RecordsType): string {
  const schemas = records.schema?.column_schemas || []
  if (!schemas.length) {
    return ''
  }
  const header = schemas.map((column) => escapeCsvCell(column.name)).join(',')
  const lines = (records.rows || []).map((row) => schemas.map((_, index) => escapeCsvCell(row[index])).join(','))
  return [header, ...lines].join('\n')
}
