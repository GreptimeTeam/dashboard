import { nextTick } from 'vue'
import type { Router, RouteLocationNormalizedLoaded } from 'vue-router'
import useQueryCode from '@/hooks/query-code'
import { useSeries } from '@/hooks/use-series'
import { getActiveQuerySession } from '@/views/dashboard/query/use-query-session'
import { getTourBrowseQuery, type TourStep } from './tour-steps'

async function waitForQuerySession() {
  const existing = getActiveQuerySession()
  if (existing) return existing
  await nextTick()
  await nextTick()
  return getActiveQuerySession()
}

/** Sync SQL into the shared editor and run — same path as Table Query Run. */
export async function runTourSqlExample(sql: string) {
  const trimmed = sql.trim()
  if (!trimmed) return

  const { queryType, codes, runQuery, inputFromNewLineToQueryCode, sqlView } = useQueryCode()
  queryType.value = 'sql'
  try {
    if (sqlView.value) {
      inputFromNewLineToQueryCode(trimmed, 0)
    } else {
      const existing = (codes.value.sql || '').trimEnd()
      codes.value.sql = existing ? `${existing}\n${trimmed}` : trimmed
    }
  } catch {
    const existing = (codes.value.sql || '').trimEnd()
    codes.value.sql = existing ? `${existing}\n${trimmed}` : trimmed
  }

  await nextTick()

  const session = await waitForQuerySession()
  const res = await runQuery(trimmed, 'sql', false, {} as never, 'tour-sql')
  if ((res as { cancelled?: boolean })?.cancelled) return
  if (!session) return
  if (res?.results?.length) session.appendResults(res.results)
  if (res?.log) session.appendLog(res.log)
}

/** Sync PromQL into shared series state and execute range/instant query. */
export async function runTourPromqlExample(promql: string, options: { timeLength?: string; tab?: string } = {}) {
  const trimmed = promql.trim()
  if (!trimmed) return

  const series = useSeries()
  series.currentQuery.value = trimmed

  if (options.timeLength !== undefined) {
    const length = parseInt(options.timeLength, 10)
    if (!Number.isNaN(length)) {
      series.time.value = length
      if (series.rangeTime.value.length > 0) series.rangeTime.value = []
    }
  }

  // Medium-res default when the Metrics step UI has not written `currentStep` yet.
  if (!series.currentStep.value) {
    const minutes = series.time.value || 30
    series.currentStep.value = Math.max(Math.floor((minutes * 60) / 250), 1)
  }

  await nextTick()
  if (options.tab === 'table') {
    await series.executeInstantQuery(trimmed)
  } else {
    await series.executeQuery(trimmed)
  }
}

/**
 * Logs / Traces: put the preset on the URL and let the page's existing
 * `builderForm` hydrate + auto-run path execute (no page registry).
 * Same-route re-clicks clear then re-apply so the form watch fires again.
 */
export async function runTourBuilderExample(step: TourStep, route: RouteLocationNormalizedLoaded, router: Router) {
  if (!step.location) return

  const browse = getTourBrowseQuery(step)
  const full = { ...step.location.query }
  const sameRoute = route.path === step.location.path
  const sameForm = route.query.builderForm === full.builderForm

  if (sameRoute && sameForm) {
    await router.replace({ path: step.location.path, query: browse })
    await nextTick()
  }

  await router.replace({
    path: step.location.path,
    query: full,
  })
}
