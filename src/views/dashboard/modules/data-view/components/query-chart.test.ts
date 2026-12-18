import { describe, expect, it, vi } from 'vitest'
import * as echarts from 'echarts'
import { queryChartOption, querySeries } from './query-chart'

const ts = { name: 'ts', data_type: 'TimestampNanosecond' }
const schema = {
  column_schemas: [
    { name: 'payload', data_type: 'Json' },
    ts,
    { name: 'n', data_type: 'Int64' },
    { name: 'host', data_type: 'String' },
    { name: 'load', data_type: 'Float64' },
  ],
}
const form = { chartType: 'line', xAxisType: ts, selectedYTypes: ['n'], groupBySelectedTypes: [] }
const start = 1767225600000
const nanos = (seconds: number) => `${String(start + seconds * 1000)}000000`

describe('Table Query chart', () => {
  it('mounts and resizes without cloning unrelated JSON columns or sorting the result table', () => {
    const payload = Object.assign(Object.create(null), { text: 'json' })
    const rows = [
      [payload, nanos(2), '5', 'hasOwnProperty'],
      [{ hasOwnProperty: 1 }, nanos(0), 0, 'hasOwnProperty'],
    ]
    const items = querySeries({ schema, rows }, { ...form, groupBySelectedTypes: ['host'] })
    const option = queryChartOption(items, 'line')
    expect(items[0].data).toEqual([
      [start, 0],
      [start + 2000, 5],
    ])
    expect(rows[0][1]).toBe(nanos(2))
    const chart = echarts.init(null, null, { ssr: true, renderer: 'svg', width: 900, height: 280 })
    const errors = vi.spyOn(console, 'error')
    try {
      chart.setOption(option)
      chart.resize({ width: 420, height: 280 })
      expect(chart.renderToSVGString()).toContain('hasOwnProperty')
      expect(errors).not.toHaveBeenCalled()
    } finally {
      errors.mockRestore()
      chart.dispose()
    }
  })

  it('retains all samples on dense lines and keeps single points and scatter visible', () => {
    const rows = Array.from({ length: 200 }, (_, i) => [null, nanos(i), i])
    const items = querySeries({ schema, rows }, form)
    expect(queryChartOption(items, 'line').series).toMatchObject([{ type: 'line', showSymbol: false }])
    expect(queryChartOption(items, 'line(smooth)').series).toMatchObject([
      { type: 'line', smooth: true, showSymbol: false },
    ])
    expect(queryChartOption(items, 'scatter').series).toMatchObject([{ type: 'scatter', symbolSize: 4 }])
    expect(items[0].data).toHaveLength(200)
    const single = querySeries({ schema, rows: rows.slice(0, 1) }, form)
    expect(queryChartOption(single, 'line').series).toMatchObject([{ showSymbol: true }])
  })

  it('ignores invalid times and empty series but keeps gaps, zero and multiple Y fields', () => {
    const rows = [
      [null, null, 5],
      [null, nanos(0), null, 'a', 0],
      [null, nanos(1), 'NaN', 'b', 3],
      [null, nanos(2), 1, 'a', null],
    ]
    expect(querySeries({ schema, rows }, { ...form, selectedYTypes: [] })).toEqual([])
    expect(querySeries({ schema, rows: rows.slice(0, 3) }, form)).toEqual([])
    const items = querySeries({ schema, rows }, { ...form, selectedYTypes: ['load', 'n'] })
    expect(items.map((item) => item.data.map((point) => point[1]))).toEqual([
      [0, 3, null],
      [null, null, 1],
    ])
  })

  it('keeps isolated samples visible between null gaps on dense lines', () => {
    const rows = Array.from({ length: 60 }, (_, i) => [null, nanos(i), i % 2 ? null : i])
    const items = querySeries({ schema, rows }, form)
    expect(queryChartOption(items, 'line').series).toMatchObject([{ showSymbol: true }])
  })

  it.each([
    ['Date', 1, 86400000],
    ['DateTime', 123, 123],
    ['TimestampSecond', 1, 1000],
  ] as const)('normalizes %s before plotting', (type, input, expected) => {
    const columns = schema.column_schemas.map((c) => (c.name === 'ts' ? { ...ts, data_type: type } : c))
    const items = querySeries({ schema: { column_schemas: columns }, rows: [[null, input, 1]] }, form)
    expect(items[0].data).toEqual([[expected, 1]])
  })
})

it('renders the requested PromQL range and gaps while SQL uses only returned samples', () => {
  const rows = [
    [null, nanos(90), 8],
    [null, nanos(30), 0],
  ]
  const items = querySeries({ schema, rows }, form)
  const prom = queryChartOption(items, 'line', { start: start / 1000, end: start / 1000 + 120, step: 30 })
  expect(prom.xAxis).toMatchObject({ min: start, max: start + 120000 })
  expect(prom.series).toMatchObject([
    {
      data: [
        [start, null],
        [start + 30000, 0],
        [start + 60000, null],
        [start + 90000, 8],
        [start + 120000, null],
      ],
    },
  ])
  const sql = queryChartOption(items, 'line')
  expect(sql.xAxis).toMatchObject({ min: start + 30000, max: start + 90000 })
  expect(sql.series).toMatchObject([
    {
      data: [
        [start + 30000, 0],
        [start + 90000, 8],
      ],
    },
  ])
})
