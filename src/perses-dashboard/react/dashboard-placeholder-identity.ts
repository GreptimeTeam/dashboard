function isQueryDefinition(part: unknown): boolean {
  return Boolean(part) && typeof part === 'object' && !Array.isArray(part) && 'kind' in part && 'spec' in part
}

/**
 * Identity for reusing the previous result while a new request is in flight.
 * Same dashboard query client and same query definition are enough. Time range, step, and variable
 * values stay out of the identity: the request still runs and replaces this result when it returns.
 */
export default function dashboardPlaceholderIdentity(queryKey: readonly unknown[]): string {
  const prefix = queryKey[0]
  const definition = queryKey.find(isQueryDefinition) ?? null
  return JSON.stringify([prefix, definition])
}
