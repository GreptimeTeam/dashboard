import { isJsonDataType } from '@/utils/json-display'
import type { ColumnType, TSColumn } from '@/types/query'
import { resolveColumnWidthRule } from './column-widths'
import { getSeparateFields } from './table-data'
import type { ColumnWidthRule, LogsColumnMode, SeparateField, TableData } from '../types'

export function getTimeColumnClassNames(isPrimaryTs: boolean, isTime: boolean, tsCellDetail: boolean): string {
  if (isPrimaryTs && tsCellDetail) return 'timestamp-cell ts-cell-detail-link'
  return isPrimaryTs || isTime ? 'timestamp-cell' : ''
}

export interface CellRenderOptions {
  meta: ColumnType
  isLink: boolean
  isJson: boolean
  showFilter: boolean
  slotName?: string
}

type CellRenderer = (params: { row: Record<string, unknown>; column: { field?: string } }) => unknown
type HeaderRenderer = (column: ColumnType, field: string, title: string) => unknown

/**
 * VXE column definitions for both modes. Timestamp column is first; columns
 * carry width rules and edge padding classes (legacy DataTable pads the
 * first/last column wider).
 */
export function buildVxeColumns(options: {
  columnMode: LogsColumnMode
  columns: ColumnType[]
  displayedColumns: string[] | null
  tsColumn: TSColumn | null
  linkColumn: string
  tsCellDetail: boolean
  wrapLine: boolean
  widthRules: Record<string, ColumnWidthRule>
  /** Column fields frozen to the left (`fixed: 'left'`). */
  frozenFields?: string[]
  showFilterMenu: boolean
  renderSeparateCell: (row: TableData, cell: CellRenderOptions) => unknown
  renderMergedCell: CellRenderer
  renderHeader: HeaderRenderer
  columnSlotName?: (field: string) => string | undefined
}): Record<string, unknown>[] {
  const {
    columnMode,
    columns,
    displayedColumns,
    tsColumn,
    linkColumn,
    tsCellDetail,
    wrapLine,
    widthRules,
    frozenFields = [],
    showFilterMenu,
    renderSeparateCell,
    renderMergedCell,
    renderHeader,
    columnSlotName,
  } = options
  // VXE's separate fixed pane can lag behind wrapped row heights.
  // Keep all cells in one pane without changing the drag restrictions.
  const frozenSet = new Set(wrapLine ? [] : frozenFields.filter(Boolean))

  const cols: Record<string, unknown>[] = []
  const tsName = tsColumn?.name
  const merge = columnMode !== 'separate'
  // Keep ellipsis as the grid default and opt in to auto height per column.
  // With grid-wide showOverflow=false VXE 4.21 also schedules height passes at
  // 2s and 5s, which can move the rendered rows outside the viewport mid-scroll.
  const showOverflow = wrapLine ? false : 'ellipsis'
  const contentColumn = (field: string, title: string, extra: Record<string, unknown> = {}) => ({
    field,
    title,
    showOverflow,
    ...extra,
  })
  const edgeClass = (index: number, total: number) =>
    [index === 0 ? 'dg-edge-left' : '', index === total - 1 ? 'dg-edge-right' : ''].filter(Boolean).join(' ')

  const metaByName = new Map(columns.map((column) => [column.name, column]))
  // Resolve body behavior once per column. Plain text stays on VXE's native path.
  const cellForField = (meta: ColumnType, isTime: boolean, isLink: boolean) => {
    const field = meta.name
    const isJson = isJsonDataType(meta.data_type)
    const showFilter = showFilterMenu && !isTime
    const slotName = columnSlotName?.(field)
    // VXE interprets dotted and bracketed SQL aliases as nested paths.
    const literalKey = field.includes('.') || field.includes('[')
    if (!slotName && !isLink && !showFilter && !isJson && !literalKey) return {}
    const cell = { meta, isLink, isJson, showFilter, slotName }
    return { default: ({ row }: { row: TableData }) => renderSeparateCell(row, cell) }
  }

  if (merge) {
    if (tsName) {
      const tsMeta = metaByName.get(tsName) ?? { name: tsName, title: tsName, data_type: tsColumn?.data_type ?? '' }
      cols.push(
        contentColumn(tsName, tsName, {
          className: [getTimeColumnClassNames(true, true, tsCellDetail), 'dg-edge-left'].filter(Boolean).join(' '),
          headerClassName: 'dg-edge-left',
          ...(frozenSet.has(tsName) ? { fixed: 'left' } : {}),
          ...(widthRules[tsName] || { width: 'auto' }),
          slots: {
            ...cellForField(tsMeta, true, false),
            header: () => renderHeader(tsMeta, tsName, tsName),
          },
        })
      )
    }
    cols.push(
      contentColumn('__merged_message', 'message', {
        ...(widthRules.__merged_message || { minWidth: 'auto' }),
        className: ['dg-detail-cell', 'dg-edge-right'].join(' '),
        headerClassName: 'dg-edge-right',
        slots: { default: renderMergedCell },
      })
    )
    return cols
  }

  const fields = getSeparateFields({ columns, displayedColumns, tsColumn, linkColumn })
  fields.forEach((item: SeparateField, index: number) => {
    const meta =
      metaByName.get(item.field) ||
      (tsColumn?.name === item.field
        ? ({ name: item.field, data_type: tsColumn.data_type || 'timestamp', title: item.title } as ColumnType)
        : ({ name: item.field, title: item.title, data_type: '' } as ColumnType))
    const classNames = [
      getTimeColumnClassNames(item.isTs, item.isTime, tsCellDetail),
      item.isLink ? 'dg-link-col' : '',
      !item.isTs && !item.isTime && !item.isLink ? 'dg-detail-cell' : '',
    ]
      .filter(Boolean)
      .join(' ')
    const edge = edgeClass(index, fields.length)
    // Prefer DataGrid's widthRules when present: they already fold page `width`
    // floors and fitContainer scaling. Re-applying explicit `width` here used to
    // turn proportional absorbers into fixed columns and undo fit-scale (Flow /
    // memory-profile Actions clipped or horizontal scroll).
    const explicitWidth = typeof meta.width === 'number' && meta.width > 0 ? meta.width : null
    const estimatedRule = widthRules[item.field]
    let rule: ColumnWidthRule = estimatedRule || {}
    if (estimatedRule && (estimatedRule.width !== undefined || estimatedRule.minWidth !== undefined)) {
      rule = estimatedRule
    } else if (item.isTs || item.isTime) {
      rule = resolveColumnWidthRule(estimatedRule, explicitWidth)
    } else if (explicitWidth) {
      rule = { width: explicitWidth }
    }
    cols.push(
      contentColumn(item.field, item.title, {
        className: [classNames, edge].filter(Boolean).join(' '),
        ...(edge ? { headerClassName: edge } : {}),
        ...(frozenSet.has(item.field) ? { fixed: 'left' } : {}),
        ...rule,
        slots: {
          ...cellForField(meta, item.isTime, item.isLink),
          header: () => renderHeader(meta, item.field, item.title),
        },
      })
    )
  })

  return cols
}
