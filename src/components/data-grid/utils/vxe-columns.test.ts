import { describe, expect, it } from 'vitest'
import { buildVxeColumns, getTimeColumnClassNames, type CellRenderOptions } from './vxe-columns'

describe('getTimeColumnClassNames', () => {
  it('marks only the primary timestamp as a link when row details are enabled', () => {
    expect(getTimeColumnClassNames(true, true, true)).toBe('timestamp-cell ts-cell-detail-link')
    expect(getTimeColumnClassNames(true, true, false)).toBe('timestamp-cell')
    expect(getTimeColumnClassNames(false, true, true)).toBe('timestamp-cell')
    expect(getTimeColumnClassNames(false, false, true)).toBe('')
  })
})

describe('buildVxeColumns', () => {
  function renderedCell(column: Record<string, unknown>) {
    const slots = column.slots as { default: (params: { row: object }) => CellRenderOptions }
    return slots.default({ row: {} })
  }
  const renderMergedCell = () => 'merged'
  const options: Parameters<typeof buildVxeColumns>[0] = {
    columns: ['ts', 'message', 'count', 'json', 'link', 'service.name', 'labels[0]', 'slot'].map((name) => ({
      name,
      title: name,
      data_type:
        ({ ts: 'TimestampMillisecond', count: 'Int64', json: 'Json' } as Record<string, string>)[name] ?? 'String',
    })),
    columnMode: 'separate',
    tsColumn: { name: 'ts', data_type: 'TimestampMillisecond' },
    linkColumn: 'link',
    tsCellDetail: true,
    displayedColumns: null,
    frozenFields: ['ts'],
    wrapLine: false,
    widthRules: {},
    showFilterMenu: false,
    renderSeparateCell: (_, cell) => cell,
    renderMergedCell,
    renderHeader: () => 'header',
    columnSlotName: (field) => (field === 'slot' ? 'column-slot' : undefined),
  }

  it('leaves prepared text to VXE and preserves custom cells and header controls', () => {
    const columns = buildVxeColumns(options)
    expect(columns[0]).toMatchObject({ field: 'ts', fixed: 'left' })
    columns.slice(0, 3).forEach((column) => {
      expect(column.showOverflow).toBe('ellipsis')
      expect(column.slots).toHaveProperty('header')
      expect(column.slots).not.toHaveProperty('default')
    })
    expect(renderedCell(columns[3])).toMatchObject({ isJson: true, showFilter: false })
    expect(renderedCell(columns[4])).toMatchObject({ isLink: true, showFilter: false })
    expect(renderedCell(columns[5]).meta.name).toBe('service.name')
    expect(renderedCell(columns[6]).meta.name).toBe('labels[0]')
    expect(renderedCell(columns[7]).slotName).toBe('column-slot')
  })

  it('keeps filter actions on non-time columns and sets overflow per column', () => {
    const columns = buildVxeColumns({ ...options, showFilterMenu: true, wrapLine: true })
    expect(columns.every((column) => column.showOverflow === false)).toBe(true)
    expect(columns[0].slots).not.toHaveProperty('default')
    expect(renderedCell(columns[1]).showFilter).toBe(true)
    expect(renderedCell(columns[3])).toMatchObject({ showFilter: true, isJson: true })
    expect(renderedCell(columns[4])).toMatchObject({ showFilter: true, isLink: true })
    expect(renderedCell(columns[7])).toMatchObject({ showFilter: true, slotName: 'column-slot' })
  })

  it('keeps time columns free of filter actions even when they need a custom slot', () => {
    const columns = buildVxeColumns({
      ...options,
      showFilterMenu: true,
      columnSlotName: () => 'column-ts',
    })
    expect(renderedCell(columns[0])).toMatchObject({ showFilter: false, slotName: 'column-ts' })
  })

  it('keeps timestamp and trace ID in the main pane only while wrapped', () => {
    const fields = ['ts', 'trace_id']
    const trace = {
      ...options,
      columns: fields.map((name) => ({
        name,
        title: name,
        data_type: name === 'ts' ? 'TimestampNanosecond' : 'String',
      })),
      frozenFields: fields,
    }
    const wrapped = buildVxeColumns({ ...trace, wrapLine: true })
    expect(wrapped.map((col) => col.field)).toEqual(fields)
    expect(wrapped.some((col) => col.fixed)).toBe(false)
    expect(buildVxeColumns(trace).map((col) => col.fixed)).toEqual(['left', 'left'])
  })

  it('keeps merged logs on their own renderer', () => {
    const columns = buildVxeColumns({ ...options, columnMode: 'merged-with-keys', wrapLine: true })
    expect(columns).toHaveLength(2)
    expect(columns[0]).not.toHaveProperty('fixed')
    expect(columns[1]).toMatchObject({
      field: '__merged_message',
      slots: { default: renderMergedCell },
      showOverflow: false,
    })
  })
})
