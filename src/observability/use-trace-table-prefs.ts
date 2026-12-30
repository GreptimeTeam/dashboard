import type { MaybeRefOrGetter } from 'vue'
import useTableColumnLayoutPref, { type TableColumnLayoutPrefOptions } from './use-table-column-layout-pref'

/**
 * Trace table column prefs: visibility + order are stored per trace table.
 * Standalone Trace Query uses denylist mode (`traceTableColumns`); Explore passes
 * `defaultVisible` and uses allowlist mode (`exploreTraceTableColumns`).
 */
export default function useTraceTablePrefs(
  tableSource: MaybeRefOrGetter<string> = '',
  options?: TableColumnLayoutPrefOptions
) {
  if (options?.defaultVisible !== undefined) {
    return useTableColumnLayoutPref('exploreTraceTableColumns', undefined, tableSource, options)
  }
  return useTableColumnLayoutPref('traceTableColumns', 'traceTableHiddenColumns', tableSource)
}
