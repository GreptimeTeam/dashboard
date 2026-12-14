import { onScopeDispose, type InjectionKey, type Ref } from 'vue'
import type { ResultType } from '@/store/modules/code-run/types'
import type { Log } from '@/types/log'
import useQueryCode from '@/hooks/query-code'
import fetchTableQueryTotalCount from '@/hooks/use-table-query-total-count'

export type RevealResultInEditor = (result: ResultType) => boolean

export interface QuerySessionState {
  results: Ref<ResultType[]>
  explainResults: Ref<ResultType[]>
  queryLogs: Ref<Log[]>
  /** 0-based statement under the SQL editor cursor; null when unknown. */
  activeStatementIndex: Ref<number | null>
  /** Focused result tab key (no editor jump). */
  activeResultKey: Ref<number | string | null>
  /**
   * Last user intent for the execution strip: result-tab click vs editor cursor move.
   * Avoids result selection permanently blocking cursor↔log sync.
   */
  logFocus: Ref<'result' | 'cursor'>
  appendResults: (newResults: ResultType[]) => void
  appendLog: (log: Log) => void
  clearAll: () => void
  removeResult: (payload: { key: number | string; type: string }) => void
  removeExplainResult: (payload: { key: number | string }) => void
  refreshSingleResult: (result: ResultType) => Promise<void>
  appendExplainResult: (result: ResultType) => void
  updateExplainResult: (result: ResultType) => void
  registerExplainAbort: (key: number | string, controller: AbortController) => void
  releaseExplainAbort: (key: number | string, controller?: AbortController) => void
  /** Editor registers a handler; result panel calls this on demand (user click). */
  registerRevealInEditor: (handler: RevealResultInEditor) => void
  revealResultInEditor: (result: ResultType) => boolean
}

// Symbol.for so the key survives HMR module re-evaluation (plain Symbol() breaks inject).
const querySessionKey: InjectionKey<QuerySessionState> = Symbol.for(
  'greptime.query-session'
) as InjectionKey<QuerySessionState>

/** Layout-level callers (e.g. query guide) sit outside provide/inject; use this instead. */
let activeQuerySession: QuerySessionState | null = null

export function getActiveQuerySession(): QuerySessionState | null {
  return activeQuerySession
}

export function provideQuerySession(): QuerySessionState {
  const { refreshResult } = useQueryCode()
  const results = ref<ResultType[]>([])
  const explainResults = ref<ResultType[]>([])
  const queryLogs = ref<Log[]>([])
  const activeStatementIndex = ref<number | null>(null)
  const activeResultKey = ref<number | string | null>(null)
  const logFocus = ref<'result' | 'cursor'>('cursor')
  let revealInEditorHandler: RevealResultInEditor | null = null

  // SSE explain streams need to be cancelled when their result tab is closed.
  const explainAbortControllers = new Map<number | string, AbortController>()

  const abortExplainStream = (key: number | string) => {
    explainAbortControllers.get(key)?.abort()
    explainAbortControllers.delete(key)
  }

  const registerExplainAbort = (key: number | string, controller: AbortController) => {
    abortExplainStream(key)
    explainAbortControllers.set(key, controller)
  }

  const releaseExplainAbort = (key: number | string, controller?: AbortController) => {
    if (!controller || explainAbortControllers.get(key) === controller) {
      explainAbortControllers.delete(key)
    }
  }

  const startTotalCountIfNeeded = (result: ResultType) => {
    if (!result.paging?.scrollPaging || !result.paging.countingTotal) return
    fetchTableQueryTotalCount(result).catch(() => undefined)
  }

  const appendResults = (newResults: ResultType[]) => {
    if (!newResults?.length) return
    const start = results.value.length
    results.value.push(...newResults)
    // Count after push so we mutate the reactive proxy (raw object writes would not paint).
    for (let i = start; i < results.value.length; i += 1) {
      startTotalCountIfNeeded(results.value[i])
    }
  }

  const appendLog = (log: Log) => {
    queryLogs.value.push(log)
  }

  const clearAll = () => {
    explainAbortControllers.forEach((controller) => controller.abort())
    explainAbortControllers.clear()
    results.value = []
    explainResults.value = []
    queryLogs.value = []
    activeStatementIndex.value = null
    activeResultKey.value = null
    logFocus.value = 'cursor'
  }

  const removeResult = (payload: { key: number | string; type: string }) => {
    results.value = results.value.filter((item) => item.key !== payload.key || item.type !== payload.type)
    if (activeResultKey.value === payload.key) {
      activeResultKey.value = null
      logFocus.value = 'cursor'
    }
  }

  const registerRevealInEditor = (handler: RevealResultInEditor) => {
    revealInEditorHandler = handler
    onScopeDispose(() => {
      if (revealInEditorHandler === handler) {
        revealInEditorHandler = null
      }
    })
  }

  const revealResultInEditor = (result: ResultType) => revealInEditorHandler?.(result) ?? false

  const removeExplainResult = (payload: { key: number | string }) => {
    abortExplainStream(payload.key)
    explainResults.value = explainResults.value.filter((item) => item.key !== payload.key)
  }

  const refreshSingleResult = async (result: ResultType) => {
    const res = await refreshResult(result)
    if (res?.log) appendLog(res.log)
    if (res?.updatedResult) {
      const indexInResults = results.value.findIndex((item) => item.key === result.key && item.type === result.type)
      if (indexInResults >= 0) {
        results.value[indexInResults] = res.updatedResult
        startTotalCountIfNeeded(results.value[indexInResults])
        return
      }

      const indexInExplain = explainResults.value.findIndex((item) => item.key === result.key)
      if (indexInExplain >= 0) {
        explainResults.value[indexInExplain] = res.updatedResult
      }
    }
  }

  const appendExplainResult = (result: ResultType) => {
    explainResults.value.push(result)
  }

  const updateExplainResult = (result: ResultType) => {
    const index = explainResults.value.findIndex((item) => item.key === result.key)
    if (index < 0) return
    // Replace the array so nested consumers always see a fresh reactive update.
    explainResults.value = explainResults.value.map((item, i) => (i === index ? result : item))
  }

  const session: QuerySessionState = {
    results,
    explainResults,
    queryLogs,
    activeStatementIndex,
    activeResultKey,
    logFocus,
    appendResults,
    appendLog,
    clearAll,
    removeResult,
    removeExplainResult,
    refreshSingleResult,
    appendExplainResult,
    updateExplainResult,
    registerExplainAbort,
    releaseExplainAbort,
    registerRevealInEditor,
    revealResultInEditor,
  }

  activeQuerySession = session
  onScopeDispose(() => {
    if (activeQuerySession === session) {
      activeQuerySession = null
    }
  })

  provide(querySessionKey, session)
  return session
}

export function useQuerySession(): QuerySessionState {
  const session = inject(querySessionKey, null)
  if (!session) throw new Error('Query session is not provided')
  return session
}
