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

export interface UseUrlQueryRunOptions {
  /** True when hydrated page state is ready to run (e.g. table + tsColumn). */
  canExecute: () => boolean
  onExecute: () => void | Promise<void>
}

/**
 * URL execute gate only: when `queryId` changes and state is ready, run once.
 * Hydrate and user-Run stay on the page — this does not mint ids or replace Run.
 */
export default function useUrlQueryRun(options: UseUrlQueryRunOptions) {
  const route = useRoute()
  let lastExecutedId: string | undefined

  function tryExecute() {
    const id = readQueryId(route.query.queryId)
    if (!id || id === lastExecutedId) return
    if (!options.canExecute()) return
    lastExecutedId = id
    nextTick(() => {
      Promise.resolve(options.onExecute()).catch(() => undefined)
    })
  }

  watch(() => route.query.queryId, tryExecute)
  // tsColumn / form may arrive after queryId (hydrate race).
  watch(
    () => options.canExecute(),
    (ready) => {
      if (ready) tryExecute()
    }
  )
}
