import { nextTick, watch } from 'vue'
import { useRoute } from 'vue-router'

/** Fresh nonce so URL writers (Guide, share links) can trigger execute. */
export function mintQueryId(): string {
  return Math.random().toString(36).substring(2, 15)
}

function readQueryId(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw) return raw
  if (Array.isArray(raw) && typeof raw[0] === 'string' && raw[0]) return raw[0]
  return undefined
}

export interface UrlQueryRunGateOptions {
  /** Current run id — `route.query.queryId` on the query pages. */
  queryId: () => unknown
  /** True when hydrated page state is ready to run (e.g. table + tsColumn). */
  canExecute: () => boolean
  onExecute: () => void | Promise<void>
}

/**
 * Run gate shared by every query surface: run once per distinct `queryId`.
 *
 * The id already present when the gate is created counts as well — a share link, a reload or
 * a new tab mounts the page with `queryId` already in the URL, so a change-only watch would
 * never see it. The `canExecute` watch covers hydration that finishes *after* the id arrives
 * (Traces hydrates in `onMounted`, where `canExecute` is still false at registration).
 *
 * Hydrate and user-Run stay on the page — this neither mints ids nor replaces Run.
 */
export interface UrlQueryRunGate {
  /**
   * Mark `id` (defaults to the current URL id) as already executed. A page that ran a query
   * itself uses this after writing its own id, so the gate does not run it a second time.
   */
  markExecuted: (id?: string) => void
}

export function createUrlQueryRunGate({ queryId, canExecute, onExecute }: UrlQueryRunGateOptions): UrlQueryRunGate {
  let lastExecutedId: string | undefined

  function tryExecute() {
    const id = readQueryId(queryId())
    if (!id || id === lastExecutedId) return
    if (!canExecute()) return
    lastExecutedId = id
    nextTick(() => {
      Promise.resolve(onExecute()).catch(() => undefined)
    })
  }

  watch(queryId, tryExecute, { immediate: true })
  // tsColumn / form may arrive after queryId (hydrate race).
  watch(
    () => canExecute(),
    (ready) => {
      if (ready) tryExecute()
    }
  )

  return {
    markExecuted(id?: string) {
      const value = readQueryId(id ?? queryId())
      if (value) lastExecutedId = value
    },
  }
}

export interface UseUrlQueryRunOptions {
  /** True when hydrated page state is ready to run (e.g. table + tsColumn). */
  canExecute: () => boolean
  onExecute: () => void | Promise<void>
}

export default function useUrlQueryRun(options: UseUrlQueryRunOptions): UrlQueryRunGate {
  const route = useRoute()
  return createUrlQueryRunGate({
    queryId: () => route.query.queryId,
    canExecute: options.canExecute,
    onExecute: options.onExecute,
  })
}
