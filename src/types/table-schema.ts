export type SemanticType = 'TIMESTAMP' | 'TAG' | 'FIELD'

export interface TableIdentity {
  database: string
  /** Raw table name from the catalog. Never a qualified SQL reference. */
  table: string
}

export interface ColumnSchema {
  name: string
  dataType: string
  semanticType?: SemanticType
  nullable: boolean
}

export interface TableSchema {
  database: string
  table: string
  columns: ColumnSchema[]
  /** Designated time index column, when the table has one. */
  timeIndex?: string
}
