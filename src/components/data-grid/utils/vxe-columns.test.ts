import { describe, expect, it } from 'vitest'
import { buildVxeColumns, getTimeColumnClassNames } from './vxe-columns'

describe('getTimeColumnClassNames', () => {
  it('keeps the toggle cursor on non-primary time columns with row detail enabled', () => {
    expect(getTimeColumnClassNames(false, true, { tsCellDetail: true, tsToggle: true })).toBe(
      'timestamp-cell timestamp-cell--toggle'
    )
  })

  it('uses the row-detail link cursor only for the primary timestamp cell', () => {
    expect(getTimeColumnClassNames(true, true, { tsCellDetail: true, tsToggle: true })).toBe(
      'timestamp-cell ts-cell-detail-link'
    )
  })

  it('drops the toggle cursor when timestamp toggling is disabled', () => {
    expect(getTimeColumnClassNames(false, true, { tsCellDetail: true, tsToggle: false })).toBe('timestamp-cell')
  })
})

describe('buildVxeColumns', () => {
  const renderSeparateCell = () => 'custom'
  const renderColumnSlot = () => 'slot'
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
    renderSeparateCell,
    renderColumnSlot,
    renderMergedCell,
    renderHeader: () => 'header',
    hasColumnSlot: (field) => field === 'slot',
  }

  it('leaves prepared text to VXE and preserves custom cells and header controls', () => {
    const columns = buildVxeColumns(options)
    expect(columns[0]).toMatchObject({ field: 'ts', fixed: 'left' })
    columns.slice(0, 3).forEach((column) => {
      expect(column.showOverflow).toBe('ellipsis')
      expect(column.slots).toHaveProperty('header')
      expect(column.slots).not.toHaveProperty('default')
    })
    columns.slice(3, 7).forEach((column) => {
      expect(column.slots).toHaveProperty('default', renderSeparateCell)
    })
    expect(columns[7].slots).toHaveProperty('default', renderColumnSlot)
  })

  it('keeps filter actions on non-time columns and sets overflow per column', () => {
    const columns = buildVxeColumns({ ...options, showFilterMenu: true, wrapLine: true })
    expect(columns.every((column) => column.showOverflow === false)).toBe(true)
    expect(columns[0].slots).not.toHaveProperty('default')
    expect(columns[1].slots).toHaveProperty('default', renderSeparateCell)
    expect(columns[7].slots).toHaveProperty('default', renderColumnSlot)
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
