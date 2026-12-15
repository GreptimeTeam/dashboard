/** Extract a user-facing message from axios / APIServer / Greptime reject payloads. */
const getRequestErrorMessage = (error: unknown, fallback = 'Unknown error'): string => {
  if (error == null || error === '') return fallback
  if (typeof error === 'string') return error
  if (typeof error === 'object') {
    const record = error as Record<string, unknown>
    if (typeof record.error === 'string' && record.error) return record.error
    if (typeof record.message === 'string' && record.message) return record.message
  }
  return fallback
}

export default getRequestErrorMessage
