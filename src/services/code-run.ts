import axios from 'axios'
import Message from '@arco-design/web-vue/es/message'
import i18n from '@/locale'
import editorAPI from '@/api/editor'
import type { AxiosRequestConfig } from 'axios'
import { postPipelineLogs } from '@/api/pipeline'
import dayjs from 'dayjs'
import { dateTypes } from '@/constants/column-types'
import { AnyObject } from '@/types/global'
import { HttpResponse, OutputType } from '@/api/interceptor'
import { isObject } from '@/utils/is'
import { formatInDashboardTz } from '@/utils/timezone'
import { parseSqlStatements } from '@/utils/sql'
import { Log, LogStatementRef, ResultInLog } from '@/types/log'
import { ResultType, DimensionType, SchemaType, PromForm, StatementSourceRange } from '@/store/modules/code-run/types'
import { shapeScrollPagingSql, type ScrollPagingMeta } from '@/utils/table-query-paging'
import lookupTimeIndexForSql from '@/utils/table-query-schema-lookup'

const resultKeyCount = reactive<{ [key: string]: number }>({})
const explainResultKeyCount = ref(0)
const refreshCounter = ref(0)
let runIdCounter = 0

export type RunCodeAbortKey = 'run-part' | 'run-all' | 'explain' | 'tour-sql' | 'url-sql'

/** Absolute editor ranges for the statements being executed. */
export interface RunCodeProvenance {
  sourceStatements?: Array<{ text: string; start: number; end: number }>
  /** Indices into sourceStatements for this request (Run part = one index). */
  executedStatementIndexes?: number[]
  editorRevision?: string
}

export type RunCodeOptions = {
  /** Table Query: enable time-keyset scroll paging for SELECT results. */
  scrollPaging?: boolean
  pageSize?: number
}

const nextRunId = () => {
  runIdCounter += 1
  return `run-${Date.now()}-${runIdCounter}`
}

const resolveStatementMeta = (
  codeInfo: string,
  type: string,
  indexInOutput: number,
  provenance?: RunCodeProvenance
): { statementIndex: number; queryText: string; sourceRange?: StatementSourceRange } => {
  const sourceStatements =
    provenance?.sourceStatements ||
    (type === 'sql'
      ? parseSqlStatements(codeInfo)
      : [{ text: codeInfo, start: 0, end: Math.max(0, codeInfo.length - 1) }])

  const executedIndexes = provenance?.executedStatementIndexes
  const statementIndex =
    executedIndexes && executedIndexes.length > 0
      ? executedIndexes[Math.min(indexInOutput, executedIndexes.length - 1)]
      : indexInOutput

  const stmt = sourceStatements[statementIndex] || sourceStatements[0]
  const queryText = stmt?.text || codeInfo
  const sourceRange: StatementSourceRange | undefined = stmt ? { start: stmt.start, end: stmt.end } : undefined

  return { statementIndex, queryText, sourceRange }
}

/** Statement refs for a failed run so the editor gutter can show error marks. */
const buildErrorStatementRefs = (codeInfo: string, type: string, provenance?: RunCodeProvenance): LogStatementRef[] => {
  const sourceStatements =
    provenance?.sourceStatements ||
    (type === 'sql'
      ? parseSqlStatements(codeInfo)
      : [{ text: codeInfo, start: 0, end: Math.max(0, codeInfo.length - 1) }])

  const indexes =
    provenance?.executedStatementIndexes && provenance.executedStatementIndexes.length > 0
      ? provenance.executedStatementIndexes
      : sourceStatements.map((_, index) => index)

  return indexes.map((statementIndex) => {
    const stmt = sourceStatements[statementIndex] || sourceStatements[0]
    return {
      statementIndex,
      queryText: stmt?.text || codeInfo,
      sourceRange: stmt ? { start: stmt.start, end: stmt.end } : undefined,
      status: 'error' as const,
    }
  })
}

const abortControllers: Partial<Record<RunCodeAbortKey, AbortController>> = {}

const isRequestCancelled = (error: unknown) =>
  axios.isCancel(error) || (error instanceof Error && (error.name === 'AbortError' || error.name === 'CanceledError'))

export const cancelRunCode = (key: RunCodeAbortKey) => {
  abortControllers[key]?.abort()
  delete abortControllers[key]
}

/** Register an AbortController for an existing abort key (e.g. Live explain SSE). */
export const registerAbortController = (key: RunCodeAbortKey, controller: AbortController) => {
  cancelRunCode(key)
  abortControllers[key] = controller
}

export const clearAbortController = (key: RunCodeAbortKey, controller?: AbortController) => {
  if (!controller || abortControllers[key] === controller) {
    delete abortControllers[key]
  }
}

export const createExplainResultKey = () => {
  explainResultKeyCount.value += 1
  return `explain-${explainResultKeyCount.value}`
}

export const EXPLAIN_RECORDS_SCHEMA = {
  column_schemas: [
    { name: 'stage', data_type: 'UInt32' },
    { name: 'node', data_type: 'UInt32' },
    { name: 'plan', data_type: 'String' },
  ],
}

const API_MAP: AnyObject = {
  sql: (code: string, _params: PromForm, config?: AxiosRequestConfig) => editorAPI.runSQL(code, undefined, config),
  python: (code: string, _params: PromForm, config?: AxiosRequestConfig) => editorAPI.runScript(code, config),
  promql: (code: string, params: PromForm, config?: AxiosRequestConfig) =>
    editorAPI.runPromQL(code, params, undefined, config),
}

const CODE_TO_PAGE: { [key: string]: string } = {
  sql: 'query',
  promql: 'query',
  python: 'scripts',
}

const getDimensionsAndXName = (schemas: SchemaType[]) => {
  const dimensions: Array<DimensionType> = []
  let xAxis = ''
  let findTimeFlag = false
  schemas.forEach((schema: SchemaType) => {
    if (!findTimeFlag && dateTypes.find((type: string) => type === schema.data_type)) {
      findTimeFlag = true
      xAxis = schema.name
    }
    dimensions.push({ name: schema.name })
  })
  return { dimensions, xAxis }
}

const createResultFromOutput = (
  output: OutputType,
  query: string,
  type: string,
  resultType: string,
  key?: number | string,
  provenanceMeta?: {
    runId?: string
    statementIndex?: number
    sourceRange?: StatementSourceRange
    editorRevision?: string
  }
): ResultType => {
  const rowLength = output.records.rows.length
  const pageType = CODE_TO_PAGE[type]

  let resultKey = key
  if (key === undefined) {
    if (resultType === 'explain') {
      resultKey = `explain-${(explainResultKeyCount.value += 1)}`
    } else {
      if (Reflect.has(resultKeyCount, pageType)) {
        resultKeyCount[pageType] += 1
      } else {
        resultKeyCount[pageType] = 0
      }
      resultKey = resultKeyCount[pageType]
    }
  }

  return {
    records: output.records,
    dimensionsAndXName:
      rowLength === 0 ? { dimensions: [], xAxis: '' } : getDimensionsAndXName(output.records.schema.column_schemas),
    key: resultKey,
    type,
    name: resultType,
    executionTime: 0,
    query,
    runId: provenanceMeta?.runId,
    statementIndex: provenanceMeta?.statementIndex,
    sourceRange: provenanceMeta?.sourceRange,
    editorRevision: provenanceMeta?.editorRevision,
  }
}

const createLogFromResponse = (
  res: HttpResponse,
  codeInfo: string,
  type: string,
  params: PromForm,
  resultsInLog: Array<ResultInLog>,
  extras?: {
    runId?: string
    resultKeys?: Array<number | string>
    statements?: LogStatementRef[]
    editorRevision?: string
  }
): Log => {
  const message = resultsInLog
    .map((result: ResultInLog) =>
      i18n.global.tc(`dashboard.${result.type}`, result.rowCount, { rowCount: result.rowCount })
    )
    .join(`;\n`)

  const log: Log = {
    type,
    ...res,
    codeInfo,
    message,
    codeTooltip: codeInfo,
    runId: extras?.runId,
    resultKeys: extras?.resultKeys,
    statements: extras?.statements,
    editorRevision: extras?.editorRevision,
  }

  if (type === 'promql') {
    let start
    let end
    if (params.time !== 0) {
      const now = dayjs()
      end = now.unix()
      start = now.subtract(params.time, 'minute').unix()
    } else {
      ;[start, end] = params.range
    }
    log.promInfo = {
      Start: formatInDashboardTz(+start * 1000),
      End: formatInDashboardTz(+end * 1000),
      Step: params.step,
      Query: codeInfo,
    }
  }
  return log
}

export const getExplainResultKeyCount = () => explainResultKeyCount

function prepareScrollPagingCode(
  codeInfo: string,
  type: string,
  provenance: RunCodeProvenance | undefined,
  options: RunCodeOptions | undefined
): {
  execCode: string
  /** Per source-statement index → paging meta when shaped. */
  pagingByStatement: Map<number, Omit<ScrollPagingMeta, 'hasMore' | 'loadingMore'>>
} {
  const pagingByStatement = new Map<number, Omit<ScrollPagingMeta, 'hasMore' | 'loadingMore'>>()
  if (type !== 'sql' || !options?.scrollPaging) {
    return { execCode: codeInfo, pagingByStatement }
  }

  const sourceStatements = provenance?.sourceStatements || parseSqlStatements(codeInfo)
  const indexes =
    provenance?.executedStatementIndexes && provenance.executedStatementIndexes.length > 0
      ? provenance.executedStatementIndexes
      : sourceStatements.map((_, index) => index)

  const shapedByIndex = new Map<number, string>()
  indexes.forEach((statementIndex) => {
    const stmt = sourceStatements[statementIndex]
    if (!stmt?.text) return
    const orderTs = stmt.text.match(/\bORDER\s+BY\s+"?([\w$]+)"?/i)?.[1]
    const shaped = shapeScrollPagingSql(stmt.text, {
      pageSize: options.pageSize,
      tsColumnName: orderTs,
      fallbackTsColumnName: lookupTimeIndexForSql(stmt.text),
    })
    if (!shaped) return
    shapedByIndex.set(statementIndex, shaped.execSql)
    pagingByStatement.set(statementIndex, shaped.meta)
  })

  if (!shapedByIndex.size) {
    return { execCode: codeInfo, pagingByStatement }
  }

  // Rebuild only the executed slice when Run-part; otherwise rewrite all statements in doc order.
  if (provenance?.executedStatementIndexes?.length === 1) {
    const only = provenance.executedStatementIndexes[0]
    return { execCode: shapedByIndex.get(only) || codeInfo, pagingByStatement }
  }

  const execCode = sourceStatements.map((stmt, index) => shapedByIndex.get(index) || stmt.text).join(';\n')
  return { execCode, pagingByStatement }
}

export const runCode = async (
  codeInfo: string,
  type: string,
  withoutSave = false,
  params = {} as PromForm,
  resultType = 'result',
  abortKey: RunCodeAbortKey = 'run-part',
  provenance: RunCodeProvenance | undefined = undefined,
  options: RunCodeOptions | undefined = undefined
) => {
  cancelRunCode(abortKey)
  const abortController = new AbortController()
  abortControllers[abortKey] = abortController
  const requestConfig = { signal: abortController.signal } as AxiosRequestConfig
  const runId = nextRunId()

  const { execCode, pagingByStatement } = prepareScrollPagingCode(codeInfo, type, provenance, options)

  try {
    const createdResults: ResultType[] = []
    let oneResult = {} as ResultType
    const res: HttpResponse = await API_MAP[type](execCode, params, requestConfig)
    const resultsInLog: Array<ResultInLog> = []
    const statementRefs: LogStatementRef[] = []
    const resultKeys: Array<number | string> = []

    res.output.forEach((oneRes: OutputType, indexInOutput: number) => {
      const meta = resolveStatementMeta(codeInfo, type, indexInOutput, provenance)

      if (Reflect.has(oneRes, 'records')) {
        const rowLength = oneRes.records.rows.length
        resultsInLog.push({ type: 'select', rowCount: rowLength })
        oneResult = createResultFromOutput(oneRes, meta.queryText, type, resultType, undefined, {
          runId,
          statementIndex: meta.statementIndex,
          sourceRange: meta.sourceRange,
          editorRevision: provenance?.editorRevision,
        })
        oneResult.executionTime = res.execution_time_ms
        const pagingMeta = pagingByStatement.get(meta.statementIndex)
        if (pagingMeta) {
          const { pageSize } = pagingMeta
          oneResult.paging = {
            ...pagingMeta,
            hasMore: rowLength > 0 && rowLength >= pageSize,
            loadingMore: false,
            totalRowCount: null,
            countingTotal: true,
          }
        }
        if (!withoutSave) {
          createdResults.push(oneResult)
          resultKeys.push(oneResult.key)
        }
        statementRefs.push({
          statementIndex: meta.statementIndex,
          queryText: meta.queryText,
          sourceRange: meta.sourceRange,
          resultKey: withoutSave ? undefined : oneResult.key,
          kind: 'select',
          rowCount: rowLength,
          status: 'success',
        })
      }
      if (Reflect.has(oneRes, 'affectedrows')) {
        resultsInLog.push({ type: 'affect', rowCount: oneRes.affectedrows })
        statementRefs.push({
          statementIndex: meta.statementIndex,
          queryText: meta.queryText,
          sourceRange: meta.sourceRange,
          kind: 'affect',
          rowCount: oneRes.affectedrows,
          status: 'success',
        })
      }
    })

    if (resultType !== 'explain') {
      Message.success({
        content: resultsInLog
          .map((result: ResultInLog) =>
            i18n.global.tc(`dashboard.${result.type}`, result.rowCount, { rowCount: result.rowCount })
          )
          .join(`;\n`),
        duration: 2 * 1000,
      })
    }

    const log = createLogFromResponse(res, codeInfo, type, params, resultsInLog, {
      runId,
      resultKeys,
      statements: statementRefs,
      editorRevision: provenance?.editorRevision,
    })
    return { log, results: createdResults, lastResult: oneResult }
  } catch (error: any) {
    if (isRequestCancelled(error)) {
      return { cancelled: true }
    }
    const log: Log = {
      type,
      codeInfo,
      runId,
      editorRevision: provenance?.editorRevision,
      ...error,
      // Keep after spread so failed runs always carry gutter status ranges.
      statements: buildErrorStatementRefs(codeInfo, type, provenance),
    }
    if (isObject(error) && Reflect.has(error, 'error')) return { log, error: 'error' }
    return { error: 'error' }
  } finally {
    if (abortControllers[abortKey] === abortController) {
      delete abortControllers[abortKey]
    }
  }
}

export const refreshResult = async (query: string, key: number | string, type: string, params = {} as PromForm) => {
  const runId = nextRunId()
  try {
    const res: HttpResponse = await API_MAP[type](query, params)
    if (res.output && res.output.length > 0 && Reflect.has(res.output[0], 'records')) {
      const updatedResult = createResultFromOutput(res.output[0], query, type, 'result', key, {
        runId,
        statementIndex: 0,
        sourceRange: { start: 0, end: Math.max(0, query.length - 1) },
      })
      updatedResult.executionTime = res.execution_time_ms
      refreshCounter.value += 1
      updatedResult.refreshCount = refreshCounter.value
      const rowLength = res.output[0].records.rows.length
      const log = createLogFromResponse(res, query, type, params, [{ type: 'select', rowCount: rowLength }], {
        runId,
        resultKeys: [key],
        statements: [
          {
            statementIndex: 0,
            queryText: query,
            resultKey: key,
            kind: 'select',
            rowCount: rowLength,
            status: 'success',
          },
        ],
      })
      Message.success({ content: log.message, duration: 2 * 1000 })
      return { log, updatedResult }
    }
    const log = createLogFromResponse(res, query, type, params, [], { runId })
    return { log }
  } catch (error: any) {
    const log: Log = { type, codeInfo: query, runId, ...error }
    if (isObject(error) && Reflect.has(error, 'error')) return { log, error: 'error' }
    return { error: 'error' }
  }
}

export const saveScript = async (name: string, code: string, type = 'python') => {
  try {
    const res: any = await editorAPI.saveScript(name, code)
    return { type, codeInfo: name, ...res }
  } catch (error: any) {
    if (isObject(error) && Reflect.has(error, 'error')) throw new Error(JSON.stringify(error))
    throw new Error('error')
  }
}

export const writeInfluxDB = async (data: string, precision: string) => {
  try {
    return await editorAPI.writeInfluxDB(data, precision)
  } catch (error: any) {
    return error
  }
}

export const processLogs = async (
  data: string,
  database: string,
  table: string,
  pipeline: string,
  contentType: string
) => {
  try {
    return await postPipelineLogs(database, table, pipeline, data, contentType)
  } catch (error: any) {
    return error
  }
}

export const runWithFormat = async (code: string, queryType: string, promForm?: PromForm, format?: string) => {
  return queryType === 'sql' ? editorAPI.runSQLWithCSV(code, format) : editorAPI.runPromQL(code, promForm, format)
}
