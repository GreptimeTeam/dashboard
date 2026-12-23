import { onScopeDispose, type InjectionKey, type Ref } from 'vue'
import type { ResultType } from '@/store/modules/code-run/types'
import type { Log } from '@/types/log'
import useQueryCode from '@/hooks/query-code'
import { cancelTableQueryRequests, fetchTableQueryTotal } from '@/hooks/use-table-query-load-more'

export type RevealResultInEditor = (result: ResultType) => boolean

export interface QuerySessionState {
  browsingDatabase: Ref<string>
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
  /** Result panel registers a handler; editor gutter/status clicks select its tab. */
  registerSelectResult: (handler: (key: number | string) => boolean) => void
  selectResult: (key: number | string) => boolean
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
  let selectResultHandler: ((key: number | string) => boolean) | null = null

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

  const appendResults = (newResults: ResultType[]) => {
    const first = results.value.length
    results.value.push(...newResults)
    for (let i = first; i < results.value.length; i += 1) {
      fetchTableQueryTotal(results.value[i])
    }
  }

  const appendLog = (log: Log) => {
    queryLogs.value.push(log)
  }

  const clearAll = () => {
    explainAbortControllers.forEach((controller) => controller.abort())
    explainAbortControllers.clear()
    results.value.forEach(cancelTableQueryRequests)
    results.value = []
    explainResults.value = []
    queryLogs.value = []
    activeStatementIndex.value = null
    activeResultKey.value = null
    logFocus.value = 'cursor'
  }

  const removeResult = (payload: { key: number | string; type: string }) => {
    const result = results.value.find((item) => item.key === payload.key && item.type === payload.type)
    if (result) cancelTableQueryRequests(result)
    results.value = results.value.filter((item) => item !== result)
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

  const registerSelectResult = (handler: (key: number | string) => boolean) => {
    selectResultHandler = handler
    onScopeDispose(() => {
      if (selectResultHandler === handler) {
        selectResultHandler = null
      }
    })
  }

  const selectResult = (key: number | string) => selectResultHandler?.(key) ?? false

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
        cancelTableQueryRequests(results.value[indexInResults])
        results.value[indexInResults] = res.updatedResult
        fetchTableQueryTotal(results.value[indexInResults])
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
    browsingDatabase: ref(useAppStore().database),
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
    registerSelectResult,
    selectResult,
  }

  activeQuerySession = session
  onScopeDispose(() => {
    results.value.forEach(cancelTableQueryRequests)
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
