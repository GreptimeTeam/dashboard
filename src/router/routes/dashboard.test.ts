import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import DASHBOARD from './modules/dashboard'

// Lives outside ./modules: routes/index.ts bundles every file in that directory.
const createTestRouter = () => createRouter({ history: createMemoryHistory(), routes: [DASHBOARD as any] })

/** Follow the matched record's redirect the way the router does, without loading any page. */
const follow = (url: string) => {
  const router = createTestRouter()
  let location = router.resolve(url)
  for (let hops = 0; hops < 5; hops += 1) {
    const redirect = location.matched[location.matched.length - 1]?.redirect as any
    if (!redirect) return location
    location = router.resolve({ query: location.query, hash: location.hash, ...redirect })
  }
  throw new Error(`redirect loop: ${url}`)
}

describe('dashboard redirects', () => {
  it.each([
    ['/dashboard', '/dashboard/query'],
    ['/dashboard/tables', '/dashboard/query'],
    ['/dashboard/log-query', '/dashboard/logs-query'],
    ['/dashboard/log-pipeline', '/dashboard/logs-pipelines'],
    ['/dashboard/ingest', '/dashboard/ingest/influxdb-line-protocol/input'],
    ['/dashboard/ingest/influxdb-line-protocol', '/dashboard/ingest/influxdb-line-protocol/input'],
    ['/dashboard/ingest/log-ingestion', '/dashboard/ingest/log-ingestion/input'],
    ['/dashboard/drilldown', '/dashboard/explore'],
  ])('%s opens %s', (from, to) => {
    expect(follow(from).path).toBe(to)
  })

  it('keeps the query and hash of an old deep link', () => {
    expect(follow('/dashboard/drilldown?tab=logs#row').fullPath).toBe('/dashboard/explore?tab=logs#row')
  })
})
