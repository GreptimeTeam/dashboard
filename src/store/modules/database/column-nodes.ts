import type { TableSchema } from '@/types/table-schema'
import type { TableTreeChild } from './types'

export interface ColumnNodesResult {
  nodes: TableTreeChild[]
  timeIndexName: string
}

/**
 * Convert a parsed schema into sidebar column nodes.
 *
 * The tree keeps its legacy `%TIMESTAMP%` sentinel for "no time index" because
 * consumers render it directly; SQL generation uses TableSchema.timeIndex.
 */
export default function buildColumnNodes(
  schema: TableSchema | undefined,
  tableTitle: string,
  parentKey: number
): ColumnNodesResult {
  if (!schema) return { nodes: [], timeIndexName: '%TIMESTAMP%' }

  const nodes = schema.columns.map(
    (column): TableTreeChild => ({
      title: column.name,
      key: `${tableTitle}.${column.name}`,
      dataType: column.dataType,
      iconType: column.semanticType ?? '',
      parentKey,
      isLeaf: true,
    })
  )

  return { nodes, timeIndexName: schema.timeIndex || '%TIMESTAMP%' }
}
