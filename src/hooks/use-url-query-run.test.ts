import { describe, expect, it } from 'vitest'
import { mintQueryId } from './use-url-query-run'

describe('mintQueryId', () => {
  it('returns a non-empty opaque string', () => {
    const id = mintQueryId()
    expect(id.length).toBeGreaterThan(5)
    expect(id).not.toContain(' ')
  })

  it('returns a new value each call', () => {
    expect(mintQueryId()).not.toBe(mintQueryId())
  })
})
