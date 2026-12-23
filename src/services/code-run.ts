import { reactive, ref } from 'vue'
import axios from 'axios'
import Message from '@arco-design/web-vue/es/message'
import i18n from '@/locale'
import editorAPI from '@/api/editor'
import type { AxiosRequestConfig } from 'axios'
import { postPipelineLogs } from '@/api/pipeline'
import { resolvePromForm, promStepSeconds } from '@/utils/promql-range'
import { dateTypes } from '@/constants/column-types'
import { AnyObject } from '@/types/global'
import { HttpResponse, OutputType } from '@/api/interceptor'
import { isObject } from '@/utils/is'
import { formatInDashboardTz, getEffectiveTimezone } from '@/utils/timezone'
import { useAppStore, useDataBaseStore } from '@/store'
import { directTableSource, type PagingSchemaColumn } from '@/utils/table-query-paging'
import lookupTableQuerySchema from '@/utils/table-query-schema-lookup'
import { SEMANTIC_TYPE_MAP } from '@/views/dashboard/config'
import { parseSqlStatements } from '@/utils/sql'
import { Log, LogStatementRef, ResultInLog } from '@/types/log'
import { ResultType, DimensionType, SchemaType, PromForm, StatementSourceRange } from '@/store/modules/code-run/types'
import { prepareScrollQuery, readFirstPage } from './scroll-query'

async function attachColumnRoles(
  columns: SchemaType[],
  sql: string,
  database: string,
  signal: AbortSignal,
  pagingSchema?: PagingSchemaColumn[]
) {
  if (columns.every((column) => column.semantic_type)) return
  const source = directTableSource(sql)
  if (!source) return
  const roles = new Map<string, string>()
  if (!pagingSchema) {
    const [table, schema, catalog] = source.parts.reverse()
    const app = useAppStore()
    if (
      (!schema || schema === app.tableSchema) &&
      (!catalog || catalog === app.tableCatalog) &&
      database === app.database
    ) {
      const node = useDataBaseStore().tablesTreeForDatabase[database]?.find((item) => item.title === table)
      node?.columns?.forEach((column) => roles.set(column.title, column.iconType))
    }
  }
  if (!roles.size) {
    try {
      const schema = pagingSchema ?? (await lookupTableQuerySchema(source.table, database, signal, 1500))
      schema.forEach((column) => roles.set(column.name, column.semanticType))
    } catch {
      // A metadata lookup must never turn a successful SELECT into a failed query.
      return
    }
  }
  columns.forEach((column) => {
    const role = SEMANTIC_TYPE_MAP[roles.get(column.name)]
    if (role && !column.semantic_type) column.semantic_type = role
  })
}

const resultKeyCount = reactive<{ [key: string]: number }>({})
const explainResultKeyCount = ref(0)
const refreshCounter = ref(0)

export type RunCodeAbortKey = 'run-part' | 'run-all' | 'explain' | 'tour-sql' | 'url-sql' | `refresh-${string}`

/** Absolute editor ranges for the statements being executed. */
export interface RunCodeProvenance {
  sourceStatements?: Array<{ text: string; start: number; end: number }>
  /** Indices into sourceStatements for this request (Run part = one index). */
  executedStatementIndexes?: number[]
}

export type RunCodeOptions = {
  /** Table Query: enable time-keyset scroll paging for SELECT results. */
  scrollPaging?: boolean
  database?: string
  timezone?: string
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
    statementIndex?: number
    sourceRange?: StatementSourceRange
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
    statementIndex: provenanceMeta?.statementIndex,
    sourceRange: provenanceMeta?.sourceRange,
  }
}

const createLogFromResponse = (
  res: HttpResponse,
  codeInfo: string,
  type: string,
  params: PromForm,
  resultsInLog: Array<ResultInLog>,
  extras?: {
    resultKeys?: Array<number | string>
    statements?: LogStatementRef[]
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
    resultKeys: extras?.resultKeys,
    statements: extras?.statements,
  }

  if (type === 'promql') {
    const [start, end] = params.range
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

function chartRange(form: PromForm) {
  return { start: Number(form.range[0]), end: Number(form.range[1]), step: promStepSeconds(form.step) }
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

  const submitted = type === 'promql' ? resolvePromForm(params) : params
  const scrollPaging = type === 'sql' && options?.scrollPaging
  const appStore = scrollPaging ? useAppStore() : undefined
  const database = options?.database ?? appStore?.database
  if (type === 'promql' && database) requestConfig.params = { db: database }
  const timezone = options?.timezone ?? (appStore ? getEffectiveTimezone(appStore.userTimezone) : undefined)
  if (timezone) requestConfig.headers = { 'x-greptime-timezone': timezone }

  let executedSql: string | undefined
  try {
    const firstPage = scrollPaging ? await prepareScrollQuery(codeInfo, database ?? '', abortController.signal) : null
    if (abortController.signal.aborted) return { cancelled: true }
    executedSql = firstPage?.execSql
    const createdResults: ResultType[] = []
    let oneResult = {} as ResultType
    const res: HttpResponse = scrollPaging
      ? await editorAPI.runSQL(executedSql ?? codeInfo, database, requestConfig)
      : await API_MAP[type](codeInfo, submitted, requestConfig)
    if (firstPage?.statements.length === 1 && res.output.length === 1 && res.output[0].records) {
      await attachColumnRoles(
        res.output[0].records.schema.column_schemas,
        firstPage.statements[0].text,
        database,
        abortController.signal,
        firstPage.schema
      )
      if (abortController.signal.aborted) return { cancelled: true }
    }
    const resultsInLog: Array<ResultInLog> = []
    const statementRefs: LogStatementRef[] = []
    const resultKeys: Array<number | string> = []

    res.output.forEach((oneRes: OutputType, indexInOutput: number) => {
      const meta = resolveStatementMeta(codeInfo, type, indexInOutput, provenance)

      if (Reflect.has(oneRes, 'records')) {
        const { records, paging, limitNotice } = firstPage
          ? readFirstPage(firstPage, oneRes.records, indexInOutput)
          : { records: oneRes.records, paging: undefined, limitNotice: undefined }
        const rowLength = records.rows.length
        resultsInLog.push({ type: 'select', rowCount: rowLength })
        oneResult = createResultFromOutput(
          {
            ...oneRes,
            records,
          },
          meta.queryText,
          type,
          resultType,
          undefined,
          {
            statementIndex: meta.statementIndex,
            sourceRange: meta.sourceRange,
          }
        )
        oneResult.executionTime = res.execution_time_ms
        if (type === 'promql') oneResult.promRange = chartRange(submitted)
        if (database) oneResult.database = database
        if (scrollPaging) {
          oneResult.timezone = timezone
          oneResult.paging = paging
          oneResult.limitNotice = limitNotice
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

    const log = createLogFromResponse(res, codeInfo, type, submitted, resultsInLog, {
      resultKeys,
      statements: statementRefs,
    })
    log.executedSql = executedSql
    return { log, results: createdResults, lastResult: oneResult }
  } catch (error: any) {
    if (abortController.signal.aborted || isRequestCancelled(error)) {
      return { cancelled: true }
    }
    const log: Log = {
      type,
      ...error,
      codeInfo,
      executedSql,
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

export const refreshResult = async (
  query: string,
  key: number | string,
  type: string,
  params: PromForm,
  database?: string
) => {
  try {
    const submitted = type === 'promql' ? resolvePromForm(params) : params
    const res: HttpResponse = await API_MAP[type](query, submitted, database ? { params: { db: database } } : undefined)
    if (res.output && res.output.length > 0 && Reflect.has(res.output[0], 'records')) {
      const updatedResult = createResultFromOutput(res.output[0], query, type, 'result', key, {
        statementIndex: 0,
        sourceRange: { start: 0, end: Math.max(0, query.length - 1) },
      })
      updatedResult.executionTime = res.execution_time_ms
      updatedResult.database = database
      if (type === 'promql') updatedResult.promRange = chartRange(submitted)
      refreshCounter.value += 1
      updatedResult.refreshCount = refreshCounter.value
      const rowLength = res.output[0].records.rows.length
      const log = createLogFromResponse(res, query, type, submitted, [{ type: 'select', rowCount: rowLength }], {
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
    const log = createLogFromResponse(res, query, type, submitted, [])
    return { log }
  } catch (error: any) {
    const log: Log = { type, codeInfo: query, ...error }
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
  return queryType === 'sql'
    ? editorAPI.runSQLWithCSV(code, format)
    : editorAPI.runPromQL(code, resolvePromForm(promForm), format)
}
