import { describe, expect, it } from 'vitest'
import type { TableSchema } from '@/types/table-schema'
import buildColumnNodes from './column-nodes'

function schema(columns: TableSchema['columns'], timeIndex?: string): TableSchema {
  return { database: 'public', table: 'http_requests', columns, timeIndex }
}

describe('buildColumnNodes', () => {
  it('maps schema columns into tree nodes', () => {
    const data = schema(
      [
        { name: 'ts', dataType: 'TimestampMillisecond', semanticType: 'TIMESTAMP', nullable: false },
        { name: 'host', dataType: 'String', semanticType: 'FIELD', nullable: true },
        { name: 'service', dataType: 'String', semanticType: 'TAG', nullable: true },
      ],
      'ts'
    )

    const { nodes, timeIndexName } = buildColumnNodes(data, 'http_requests', 42)

    expect(timeIndexName).toBe('ts')
    expect(nodes).toHaveLength(3)
    expect(nodes[0]).toMatchObject({
      title: 'ts',
      key: 'http_requests.ts',
      dataType: 'TimestampMillisecond',
      iconType: 'TIMESTAMP',
      parentKey: 42,
      isLeaf: true,
    })
    expect(nodes[2]).toMatchObject({ title: 'service', iconType: 'TAG' })
  })

  it('uses the legacy sentinel when there is no time index', () => {
    const data = schema([{ name: 'value', dataType: 'Float64', semanticType: 'FIELD', nullable: true }])
    const { nodes, timeIndexName } = buildColumnNodes(data, 't', 0)
    expect(nodes[0]).toMatchObject({ title: 'value', dataType: 'Float64', iconType: 'FIELD' })
    expect(timeIndexName).toBe('%TIMESTAMP%')
  })

  it('handles an unavailable or empty schema', () => {
    expect(buildColumnNodes(undefined, 't', 0)).toEqual({ nodes: [], timeIndexName: '%TIMESTAMP%' })
    expect(buildColumnNodes(schema([]), 't', 0).nodes).toEqual([])
  })
})
