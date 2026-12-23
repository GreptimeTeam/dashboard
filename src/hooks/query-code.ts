import { ResultType, PromForm } from '@/store/modules/code-run/types'
import type { Log } from '@/types/log'
import { createEventHook } from '@vueuse/core'
import { EditorSelection } from '@codemirror/state'
import { parseSqlStatements } from '@/utils/sql'
import { maskSqlLiterals } from '@/utils/sql-top-level'
import {
  runCode,
  refreshResult as refreshCodeRunResult,
  runWithFormat,
  type RunCodeAbortKey,
  type RunCodeProvenance,
} from '@/services/code-run'
import type { GeneratedQuery, QuerySelection } from '@/utils/table-query-recipes'
import { clearTableSchemaCache } from '@/services/table-schema'
import containsSchemaChange from '@/utils/sql-ddl'
import { planSqlAppend } from '@/utils/sql-insertion'
import { stringType } from './types'

const schemaChanged = createEventHook<void>()
export const onTableSchemaChanged = schemaChanged.on

const sqlView = shallowRef()
const promqlView = shallowRef()

const queryType = ref('sql')
const sqlCode = ''
const promQLCode = ''
const cursorAt = ref<Array<number>>([])
const queryOptions = [
  {
    value: 'sql',
    label: 'SQL',
  },
  {
    value: 'promql',
    label: 'PromQL',
  },
]

const codes = ref({
  sql: sqlCode,
  promql: promQLCode,
} as stringType)

type RefreshResponse = {
  cancelled?: boolean
  error?: string
  log?: Log
  updatedResult?: ResultType
}

/**
 * Refresh is a new execution, but the result tab and its statement mapping stay
 * the same. The new result/log must keep pointing at that tab and statement.
 */
const preserveRefreshMapping = <T extends RefreshResponse>(res: T, result: ResultType): T => {
  if (res.cancelled) return res
  if (res.updatedResult) {
    res.updatedResult.query = result.query
    if (result.statementIndex !== undefined) {
      res.updatedResult.statementIndex = result.statementIndex
    }
    if (result.sourceRange) {
      res.updatedResult.sourceRange = result.sourceRange
    }
  }
  if (res.log) {
    if (result.query) {
      res.log.codeInfo = result.query
      res.log.codeTooltip = result.query
    }
    res.log.resultKeys = [result.key]
    if (res.log.statements?.length) {
      res.log.statements = res.log.statements.map((statement) => ({
        ...statement,
        resultKey: result.key,
        statementIndex: result.statementIndex ?? statement.statementIndex,
        sourceRange: result.sourceRange ?? statement.sourceRange,
        queryText: result.query || statement.queryText,
      }))
    }
  }
  return res
}

export default function useQueryCode(database?: Ref<string>) {
  /** Append SQL at the end; changes and selection share one undoable transaction. */
  const appendSqlQuery = (code: string, selection?: QuerySelection) => {
    queryType.value = 'sql'
    const view = sqlView.value
    const { state } = view
    const docLen = state.doc.length
    // Prefer CM6 Text.sliceString — `doc.text` / `doc.children` shapes vary by tree size.
    const endsWithNewline = docLen > 0 && state.doc.sliceString(docLen - 1, docLen) === '\n'
    const plan = planSqlAppend(docLen, endsWithNewline, code, selection)
    const range = EditorSelection.range(plan.selection.from, plan.selection.to)
    view.focus()
    view.dispatch({
      changes: { from: docLen, insert: plan.insert },
      selection: EditorSelection.create([range]),
      scrollIntoView: true,
    })
  }

  const inputFromNewLineToQueryCode = (code: string, cursorBack: number) => {
    const cursor = Math.max(0, code.length - cursorBack)
    appendSqlQuery(code, { from: cursor, to: cursor })
  }

  const inputGeneratedQuery = (query: GeneratedQuery) => {
    appendSqlQuery(query.sql, query.selection)
  }

  const runQuery = async (
    code: string,
    type = queryType.value,
    withoutSave = false,
    params: PromForm = {} as PromForm,
    abortKey: RunCodeAbortKey = 'run-part',
    provenance: RunCodeProvenance | undefined = undefined
  ) => {
    const res = await runCode(code, type, withoutSave, params, 'result', abortKey, provenance, {
      scrollPaging: type === 'sql',
      database: database?.value,
    })
    // A batch can alter a table and then fail on a later statement. Clear the
    // cache from the submitted statements, independently of the overall result.
    if (type === 'sql' && containsSchemaChange(code)) {
      clearTableSchemaCache()
      if (!('cancelled' in res && res.cancelled) && !res.error) {
        const changesDatabases = parseSqlStatements(code).some(({ text }) =>
          /^(?:CREATE|DROP|ALTER)\s+(?:DATABASE|SCHEMA)\b/i.test(maskSqlLiterals(text).trimStart())
        )
        if (changesDatabases) await useAppStore().refreshDatabaseList(undefined, { background: true })
        // Refresh the current page and its filter even if the user switched databases during execution.
        schemaChanged.trigger()
      }
    }
    return res
  }

  const clearCode = () => {
    codes.value[queryType.value] = ''
  }

  const replaceCode = (code: string) => {
    queryType.value = 'promql'
    codes.value.promql = code
  }

  const exportWithFormat = async (code: string, promForm?: PromForm, format?: string) => {
    try {
      const res: any = await runWithFormat(code, queryType.value, promForm, format)
      return res
    } catch (error) {
      const enhancedError = error instanceof Error ? error : new Error(`Export failed`)
      throw enhancedError
    }
  }

  const refreshResult = async (result: ResultType, params: PromForm = {} as PromForm): Promise<RefreshResponse> => {
    if (result.type === 'sql' && result.query) {
      const res = await runCode(result.query, result.type, true, params, 'result', `refresh-${result.key}`, undefined, {
        scrollPaging: true,
        database: result.database,
        timezone: result.timezone,
      })
      if ('cancelled' in res || res.error) return res
      const updated = res.lastResult
      if (!updated?.records) return { log: res.log }
      updated.key = result.key
      updated.refreshCount = (result.refreshCount || 0) + 1
      return preserveRefreshMapping({ log: res.log, updatedResult: updated }, result)
    }
    const res = await refreshCodeRunResult(result.query, result.key, result.type, params, result.database)
    return preserveRefreshMapping(res, result)
  }

  return {
    runQuery,
    inputFromNewLineToQueryCode,
    inputGeneratedQuery,
    replaceCode,
    refreshResult,
    sqlView,
    promqlView,
    cursorAt,
    queryOptions,
    queryType,
    codes,
    clearCode,
    exportWithFormat,
  }
}
