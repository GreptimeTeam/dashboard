export interface SchemaType {
  name: string
  data_type: string
  semantic_type?: string
}

export interface ChartFormType {
  chartType: string
  selectedYTypes: string[]
  groupBySelectedTypes: string[]
  xAxisType: SchemaType
}

export interface RecordsType {
  rows: [][]
  schema: { column_schemas: SchemaType[] }
}

export interface OutputType {
  records?: RecordsType
  affectedrows?: any
}

export interface DimensionType {
  name: string
}

/** Absolute offsets into the editor document at execution time. */
export interface StatementSourceRange {
  start: number
  end: number
}

/** Server-side scroll paging meta for Table Query (time-only keyset). */
export interface ResultScrollPaging {
  scrollPaging: true
  /** User SQL without page LIMIT (editor / refresh source). */
  baseSql: string
  tsColumnName: string
  orderBy: 'DESC' | 'ASC'
  pageSize: number
  hasMore: boolean
  loadingMore?: boolean
  /** Exact COUNT(*) for the same filters as baseSql; null while unknown / failed. */
  totalRowCount?: number | null
  /** True while the companion COUNT(*) request is in flight. */
  countingTotal?: boolean
}

export interface ResultType {
  records: RecordsType
  dimensionsAndXName: { dimensions: DimensionType[]; xAxis: string }
  key: number | string
  type: string
  name?: string
  executionTime?: number
  query?: string
  refreshCount?: number
  /** True while an analyze/stream SSE explain is in progress */
  streaming?: boolean
  /** Ties this result to one execution (shared with Log). */
  runId?: string
  /** 0-based statement index in the editor buffer at run time. */
  statementIndex?: number
  /** Editor offsets for the statement that produced this result. */
  sourceRange?: StatementSourceRange
  /** Content fingerprint used to detect stale editor mapping. */
  editorRevision?: string
  /** Table Query scroll continuation (explicit; not inferred from LIMIT). */
  paging?: ResultScrollPaging
}

export interface SeriesType {
  name: string
  type: string
  smooth: boolean
  encode: { x: string; y: string; label?: string[] }
  symbolSize: number
  datasetIndex?: number
}

export interface datasetType {
  dimensions?: DimensionType[]
  source?: Array<any>
  transform?: any
  fromDatasetIndex?: number
}

export interface PromForm {
  time: number
  range: Array<string>
  step: string
}
