import { describe, expect, it } from 'vitest'
import { normalizeUiConfig } from './ui-config'

describe('normalizeUiConfig', () => {
  it('retains exploreTraceTableColumns so Explore column preferences persist', () => {
    const layout = { opentelemetry_traces: { visible: ['timestamp', 'trace_id', 'span_attributes.http.method'] } }
    expect(normalizeUiConfig({ exploreTraceTableColumns: layout })).toEqual({ exploreTraceTableColumns: layout })
  })
})
