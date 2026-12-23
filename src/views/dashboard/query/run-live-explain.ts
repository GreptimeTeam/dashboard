import { Message } from '@arco-design/web-vue'
import i18n from '@/locale'
import type { ResultType } from '@/store/modules/code-run/types'
import {
  clearAbortController,
  createExplainResultKey,
  EXPLAIN_RECORDS_SCHEMA,
  registerAbortController,
} from '@/services/code-run'
import { runSQLAnalyzeStream, type AnalyzeStreamPayload, type AnalyzeStreamStageMetric } from '@/api/sql-analyze-stream'
import type { QuerySessionState } from './use-query-session'

const metricsToExplainRows = (metrics: AnalyzeStreamStageMetric[] = []) =>
  metrics.map((item) => [item.stage, item.node, typeof item.plan === 'string' ? item.plan : JSON.stringify(item.plan)])

const buildExplainResultFromPayload = (
  base: ResultType,
  payload: AnalyzeStreamPayload,
  streaming: boolean
): ResultType => {
  const records = payload.output?.records
    ? payload.output.records
    : ({
        schema: {
          column_schemas: EXPLAIN_RECORDS_SCHEMA.column_schemas.map((col) => ({ ...col })),
        },
        rows: metricsToExplainRows(payload.metrics),
      } as ResultType['records'])

  return {
    ...base,
    records,
    dimensionsAndXName: { dimensions: [], xAxis: '' },
    executionTime: payload.elapsed_ms ?? base.executionTime,
    streaming,
  }
}

/** Build the analyze/stream command for a plain SQL statement. */
export function buildSqlExplainCommand(queryString: string): string {
  return `EXPLAIN ANALYZE VERBOSE FORMAT JSON ${queryString}`
}

/**
 * Run EXPLAIN ANALYZE VERBOSE (or TQL ANALYZE VERBOSE) through `/v1/sql/analyze/stream`
 * and push progressive results into the active query session.
 */
export async function runLiveExplain(explainCommand: string, session: QuerySessionState): Promise<void> {
  const abortController = new AbortController()
  registerAbortController('explain', abortController)

  const liveResult: ResultType = {
    records: {
      schema: {
        column_schemas: EXPLAIN_RECORDS_SCHEMA.column_schemas.map((col) => ({ ...col })),
      },
      rows: [],
    },
    dimensionsAndXName: { dimensions: [], xAxis: '' },
    key: createExplainResultKey(),
    type: 'sql',
    name: 'explain',
    executionTime: 0,
    query: explainCommand,
    database: session.database.value,
    streaming: true,
  }
  session.appendExplainResult(liveResult)
  session.registerExplainAbort(liveResult.key, abortController)

  let latest = liveResult
  let terminalHandled = false
  let parseErrorReported = false
  const t = i18n.global.t.bind(i18n.global)

  try {
    await runSQLAnalyzeStream(
      explainCommand,
      {
        onError: (error) => {
          if (parseErrorReported) return
          parseErrorReported = true
          Message.error(`${t('dashboard.explainLiveFailed')}: ${error.message}`)
        },
        onEvent: (event, payload) => {
          if (event === 'metrics') {
            latest = {
              ...latest,
              streaming: true,
              executionTime: payload.elapsed_ms ?? latest.executionTime,
            }
            session.updateExplainResult(latest)
            latest = buildExplainResultFromPayload(latest, payload, true)
            session.updateExplainResult(latest)
            return
          }

          if (event === 'final') {
            terminalHandled = true
            latest = buildExplainResultFromPayload(latest, payload, false)
            session.updateExplainResult(latest)
            return
          }

          terminalHandled = true
          latest = { ...latest, streaming: false, executionTime: payload.elapsed_ms ?? latest.executionTime }
          session.updateExplainResult(latest)
          if (event === 'error') {
            Message.error(payload.reason || t('dashboard.explainLiveFailed'))
          }
        },
      },
      { signal: abortController.signal, snapshotIntervalMs: 1000, database: liveResult.database }
    )

    if (!terminalHandled) {
      session.updateExplainResult({ ...latest, streaming: false })
      if (!abortController.signal.aborted) {
        Message.warning(t('dashboard.explainLiveStreamEnded'))
      }
    }
  } catch (error: any) {
    session.updateExplainResult({ ...latest, streaming: false })
    if (abortController.signal.aborted || error?.name === 'AbortError') return
    Message.error(error?.message || t('dashboard.explainLiveFailed'))
  } finally {
    session.releaseExplainAbort(liveResult.key, abortController)
    clearAbortController('explain', abortController)
  }
}
