import { describe, it, expect, vi, afterEach } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { stripJsonExtension, isFrameMessage, dashboardTitle } from './identity'
import { buildSnapshotDashboard } from './snapshot/buildSnapshotDashboard'
import { parseDashboardImport } from './snapshot/parseDashboardImport'

vi.mock('./snapshot/prefetchMissingPanelQueries', () => ({}))
vi.mock('./snapshot/collectFromQueryCache', () => ({
  collectPanelDataFromQueryCache: () => ({ panelData: {}, debug: {}, timeRange: {} }),
}))

afterEach(() => vi.unstubAllGlobals())
describe('dashboard identity', () => {
  it('only strips the file suffix', () => {
    expect(stripJsonExtension('db.v2.json')).toBe('db.v2')
    expect(stripJsonExtension('db.v2')).toBe('db.v2')
  })
  it('keeps dotted snapshot names', async () => {
    const { dashboard } = await buildSnapshotDashboard(
      new QueryClient(),
      {
        kind: 'Dashboard',
        metadata: { name: 'db', project: 'default', version: 0 },
        spec: { duration: '1h', panels: {}, layouts: [], variables: [] },
      },
      { snapshotName: 'db.v2-snapshot' }
    )
    expect(dashboard.metadata.name).toBe('db.v2-snapshot')
    expect(dashboard.spec.display?.name).toBe('db.v2-snapshot')
  })
  it('requires the current window, origin and session', () => {
    vi.stubGlobal('window', { location: { origin: 'https://local' } })
    const source = {} as Window
    const event = { source, origin: 'https://local', data: { session: 'a' } } as MessageEvent
    expect(isFrameMessage(event, source, 'a')).toBe(true)
    expect(isFrameMessage(event, source, 'b')).toBe(false)
    expect(isFrameMessage(event, {} as Window, 'a')).toBe(false)
    expect(isFrameMessage({ ...event, origin: 'https://other' }, source, 'a')).toBe(false)
  })
})

it('keeps an imported title independent of its resource name', () => {
  const raw = JSON.stringify({
    kind: 'Dashboard',
    metadata: { name: 'prod' },
    spec: { display: { name: 'Production DB' }, panels: {}, layouts: [], variables: [] },
  })
  const result = parseDashboardImport(raw)
  expect(result.ok && result.dashboard.metadata.name).toBe('prod')
  expect(result.ok && dashboardTitle(JSON.stringify(result.dashboard), 'prod')).toBe('Production DB')
  const renamed = parseDashboardImport(raw, { nameOverride: 'dev.v2' })
  expect(renamed.ok && renamed.dashboard.spec.display?.name).toBe('dev.v2')
})
