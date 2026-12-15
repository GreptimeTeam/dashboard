import { beforeEach, describe, expect, it, vi } from 'vitest'

import { isPipelinesTableMissing, list } from './pipeline'

const { runSQL } = vi.hoisted(() => ({ runSQL: vi.fn() }))

vi.mock('./editor', () => ({ default: { runSQL } }))

const missingTablePayload = { error: 'Failed to plan SQL: Table not found: greptime_private.pipelines' }
const forbiddenPayload = { error: 'Permission denied', status: 403 }

describe('pipelines list', () => {
  beforeEach(() => {
    runSQL.mockReset()
  })

  it('treats a missing greptime_private.pipelines table as an empty list', async () => {
    runSQL.mockRejectedValue(missingTablePayload)

    await expect(list()).resolves.toEqual([])
  })

  it('rethrows a permission error so the page can report it', async () => {
    runSQL.mockRejectedValue(forbiddenPayload)

    await expect(list()).rejects.toBe(forbiddenPayload)
  })

  it('rethrows other failures instead of hiding them behind an empty list', async () => {
    runSQL.mockRejectedValue({ error: 'Internal error' })

    await expect(list()).rejects.toEqual({ error: 'Internal error' })
  })

  it('maps rows to name/version', async () => {
    runSQL.mockResolvedValue({
      code: 0,
      output: [{ records: { schema: { column_schemas: [] }, rows: [['logs_v1', '1700000000000000000']] } }],
    })

    await expect(list()).resolves.toEqual([{ name: 'logs_v1', version: '2023-11-14T22:13:20.000000000Z' }])
  })
})

describe('isPipelinesTableMissing', () => {
  it('matches the planner message for the pipelines table only', () => {
    expect(isPipelinesTableMissing(missingTablePayload)).toBe(true)
    expect(isPipelinesTableMissing({ error: 'Failed to plan SQL: Table not found: greptime_private.flows' })).toBe(
      false
    )
  })

  it('does not match permission or network errors', () => {
    expect(isPipelinesTableMissing(forbiddenPayload)).toBe(false)
    expect(isPipelinesTableMissing(new Error('Network Error'))).toBe(false)
    expect(isPipelinesTableMissing(null)).toBe(false)
  })
})
