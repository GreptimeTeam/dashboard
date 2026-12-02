import { nextTick } from 'vue'
import useQueryCode from '@/hooks/query-code'
import { getActiveQuerySession } from '@/views/dashboard/query/use-query-session'

/** Query page mounts after navigation; give Vue two ticks to provide the shared session. */
export async function waitForQuerySession() {
  const existing = getActiveQuerySession()
  if (existing) return existing
  await nextTick()
  await nextTick()
  return getActiveQuerySession()
}

/** Best-effort editor sync for Explain — must not gate the explain request. */
export function appendSqlToEditor(sql: string) {
  const trimmed = sql.trim()
  if (!trimmed) return

  const { queryType, codes, inputFromNewLineToQueryCode, sqlView } = useQueryCode()
  queryType.value = 'sql'

  const appendToCodes = () => {
    const existing = (codes.value.sql || '').trimEnd()
    codes.value.sql = existing ? `${existing}\n${trimmed}` : trimmed
  }

  try {
    if (sqlView.value) {
      inputFromNewLineToQueryCode(trimmed, 0)
      return
    }
  } catch {
    // CodeMirror may not be ready — seed `codes` instead.
  }
  appendToCodes()
}
