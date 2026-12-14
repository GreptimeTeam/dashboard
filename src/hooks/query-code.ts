import { ResultType, PromForm } from '@/store/modules/code-run/types'
import type { Log } from '@/types/log'
import { TableTreeParent } from '@/store/modules/database/types'
import { EditorSelection } from '@codemirror/state'
import { sqlFormatter } from '@/utils/sql'
import {
  runCode,
  refreshResult as refreshCodeRunResult,
  runWithFormat,
  type RunCodeAbortKey,
  type RunCodeProvenance,
} from '@/services/code-run'
import { stringType } from './types'

import useSiderTabs from './sider-tabs'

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

export default function useQueryCode() {
  const inputFromNewLineToQueryCode = (code: string, cursorBack: number) => {
    queryType.value = 'sql'
    const { state } = sqlView.value
    const docLen = state.doc.length
    // Prefer CM6 Text.sliceString — `doc.text` / `doc.children` shapes vary by tree size.
    const needsLeadingNewline = docLen > 0 && state.doc.sliceString(docLen - 1, docLen) !== '\n'
    const insert = `${needsLeadingNewline ? '\n' : ''}${code}`
    const cursorPosition = docLen + insert.length - cursorBack
    sqlView.value.focus()
    sqlView.value.dispatch({
      changes: { from: docLen, insert },
      selection: EditorSelection.create([EditorSelection.cursor(cursorPosition)]),
      scrollIntoView: true,
    })
  }

  // Parse SQL command to extract operation details
  const parseSqlCommand = (sql: string) => {
    const regex =
      /\bSHOW\s+CREATE\s+TABLE\b|(?:CREATE|DROP|ALTER)\s+(DATABASE|TABLE)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?[`"]?([\w.-]+)[`"]?/gi

    // Reset regex state to ensure proper matching
    regex.lastIndex = 0
    const match = regex.exec(sql)

    // Return immediately after finding the first match
    if (match && match[1]) {
      // Extract action from the full match
      const fullMatch = match[0]
      const action = fullMatch.split(/\s+/)[0].toUpperCase() // First word is the action
      return {
        action,
        object: match[1].toUpperCase(),
        name: match[2],
      }
    }

    return null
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
      // Table Query: explicit scroll paging for SQL selects (LIMIT does not decide enablement).
      scrollPaging: type === 'sql',
    })
    if ((res as { cancelled?: boolean })?.cancelled) {
      return res
    }
    if (!res.error && type === 'sql') {
      const sql = code
      const command = parseSqlCommand(sql)

      if (command) {
        const { refreshTables, loadMoreColumns } = useSiderTabs()
        const { originTablesTree } = storeToRefs(useDataBaseStore())
        const { refreshDatabaseList } = useAppStore()

        const commandType = `${command.action}_${command.object}`

        switch (commandType) {
          case 'CREATE_DATABASE':
          case 'DROP_DATABASE':
            await refreshDatabaseList()
            break
          case 'CREATE_TABLE':
          case 'DROP_TABLE':
            refreshTables()
            break
          case 'ALTER_TABLE': {
            const tableNodeData = originTablesTree.value.find((item: TableTreeParent) => item.title === command.name)
            if (tableNodeData) {
              await loadMoreColumns(tableNodeData, true)
              // Update new children; the page may have changed while waiting.
              const currentNode = originTablesTree.value[tableNodeData.key]
              if (currentNode && currentNode.title === tableNodeData.title) {
                currentNode.children = currentNode[currentNode.childrenType]
              }
            }
            break
          }
          default:
            break
        }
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
    const userSql = result.paging?.baseSql || result.query
    // Re-run through runCode so scrollPaging shaping stays consistent with the first run.
    if (result.type === 'sql' && result.paging?.scrollPaging && userSql) {
      const res = await runCode(userSql, result.type, true, params, 'result', 'run-part', undefined, {
        scrollPaging: true,
        pageSize: result.paging.pageSize,
        tsColumnName: result.paging.tsColumnName,
      })
      if ((res as { cancelled?: boolean })?.cancelled) return res
      const updated = (res as { lastResult?: ResultType }).lastResult
      if (updated) {
        updated.key = result.key
        updated.refreshCount = (result.refreshCount || 0) + 1
        return preserveRefreshMapping({ log: (res as { log?: Log }).log, updatedResult: updated }, result)
      }
    }
    const res = await refreshCodeRunResult(userSql || result.query, result.key, result.type, params)
    return preserveRefreshMapping(res, result)
  }

  return {
    runQuery,
    inputFromNewLineToQueryCode,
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
