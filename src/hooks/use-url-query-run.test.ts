import { describe, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import { createUrlQueryRunGate, mintQueryId } from './use-url-query-run'

/** One `nextTick` for the watcher flush, one for the deferred `onExecute`. */
async function flush() {
  await nextTick()
  await nextTick()
}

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

describe('createUrlQueryRunGate', () => {
  it('runs the queryId already present when the page mounts (share link / reload / new tab)', async () => {
    const url = reactive({ queryId: 'share-1' })
    const ran: string[] = []

    createUrlQueryRunGate({
      queryId: () => url.queryId,
      canExecute: () => true,
      onExecute: () => {
        ran.push('run')
      },
    })
    await flush()

    expect(ran).toEqual(['run'])
  })

  it('runs once per distinct id', async () => {
    const url = reactive({ queryId: 'a' })
    let runs = 0

    createUrlQueryRunGate({
      queryId: () => url.queryId,
      canExecute: () => true,
      onExecute: () => {
        runs += 1
      },
    })
    await flush()
    expect(runs).toBe(1)

    url.queryId = 'b'
    await flush()
    expect(runs).toBe(2)

    // Same value re-assigned — nothing new to run.
    url.queryId = 'b'
    await flush()
    expect(runs).toBe(2)
  })

  it('holds the pending id until the page state is ready', async () => {
    const state = reactive({ queryId: 'later', ready: false })
    const ran: string[] = []

    createUrlQueryRunGate({
      queryId: () => state.queryId,
      canExecute: () => state.ready,
      onExecute: () => {
        ran.push('run')
      },
    })
    await flush()
    expect(ran).toEqual([])

    state.ready = true
    await flush()
    expect(ran).toEqual(['run'])
  })

  it('does nothing when the URL carries no id', async () => {
    const url = reactive<{ queryId?: string }>({})
    let runs = 0

    createUrlQueryRunGate({
      queryId: () => url.queryId,
      canExecute: () => true,
      onExecute: () => {
        runs += 1
      },
    })
    await flush()

    expect(runs).toBe(0)
  })
})
