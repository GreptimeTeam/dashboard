import { describe, expect, it } from 'vitest'
import dashboardPlaceholderIdentity from './dashboard-placeholder-identity'

const definition = {
  kind: 'TimeSeriesQuery',
  spec: { plugin: { kind: 'PrometheusTimeSeriesQuery', spec: { query: 'up{pod=~"$datanode"}' } } },
}

const otherDefinition = {
  kind: 'TimeSeriesQuery',
  spec: { plugin: { kind: 'PrometheusTimeSeriesQuery', spec: { query: 'up' } } },
}

describe('dashboardPlaceholderIdentity', () => {
  it('reuses the previous result when only the time range changes', () => {
    const earlier = [
      'query',
      'TimeSeriesQuery',
      definition,
      { start: new Date(0), end: new Date(60_000) },
      '["a","b"]',
      15000,
      'range',
    ]
    const later = [
      'query',
      'TimeSeriesQuery',
      definition,
      { start: new Date(30_000), end: new Date(90_000) },
      '[]',
      5000,
      'range',
    ]
    expect(dashboardPlaceholderIdentity(later)).toBe(dashboardPlaceholderIdentity(earlier))
  })

  it('reuses the previous result when the variable value changes', () => {
    const allNodes = [
      'query',
      'TimeSeriesQuery',
      definition,
      { start: new Date(0), end: new Date(60_000) },
      '["a","b"]',
      15000,
      'range',
    ]
    const oneNode = [
      'query',
      'TimeSeriesQuery',
      definition,
      { start: new Date(0), end: new Date(60_000) },
      '["a"]',
      15000,
      'range',
    ]
    expect(dashboardPlaceholderIdentity(oneNode)).toBe(dashboardPlaceholderIdentity(allNodes))
  })

  it('keeps a different query as a different panel', () => {
    const current = [
      'query',
      'TimeSeriesQuery',
      definition,
      { start: new Date(0), end: new Date(60_000) },
      '["a"]',
      15000,
      'range',
    ]
    const other = [
      'query',
      'TimeSeriesQuery',
      otherDefinition,
      { start: new Date(0), end: new Date(60_000) },
      '["a"]',
      15000,
      'range',
    ]
    expect(dashboardPlaceholderIdentity(other)).not.toBe(dashboardPlaceholderIdentity(current))
  })

  it('reuses list-variable options across a time-only refresh', () => {
    const variable = { kind: 'ListVariable', spec: { name: 'datanode' } }
    const earlier = ['variable', variable, { start: new Date(0), end: new Date(60_000) }, '["a","b"]']
    const later = ['variable', variable, { start: new Date(30_000), end: new Date(90_000) }, '[]']
    expect(dashboardPlaceholderIdentity(later)).toBe(dashboardPlaceholderIdentity(earlier))
  })
})
