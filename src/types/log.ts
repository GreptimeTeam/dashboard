export interface ResultInLog {
  type: string
  rowCount: number
}

/** Per-statement summary for one execution (Run / Run All). */
export interface LogStatementRef {
  statementIndex: number
  queryText: string
  sourceRange?: { start: number; end: number }
  resultKey?: number | string
  kind?: 'select' | 'affect'
  rowCount?: number
  status?: 'success' | 'error'
}

export interface Log {
  sql?: string
  error?: string
  name?: string
  type: string
  promInfo?: object
  /** Original input for editor actions and history. */
  codeInfo: string
  /** Initial SQL request after paging and preview limits, including Run All batches. */
  executedSql?: string
  codeTooltip?: string
  message: string
  startTime?: string
  networkTime?: number
  /** Server-side execution time from the API response (ms). */
  execution_time_ms?: number
  /** Result keys created by this execution (select outputs). */
  resultKeys?: Array<number | string>
  /** Statement-level refs; prefer over matching on codeInfo text. */
  statements?: LogStatementRef[]
}
