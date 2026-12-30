import type { UiConfig } from './types'

export const UI_KEYS = [
  'theme',
  'navbar',
  'hideMenu',
  'menuCollapse',
  'footer',
  'menuWidth',
  'device',
  'hideSidebar',
  'locale',
  'compactRows',
  'querySidebarWidth',
  'metricsSidebarWidth',
  'persesSidebarWidth',
  'drilldownMetricsSidebarWidth',
  'queryEditorHeight',
  'logQueryChartExpanded',
  'traceChartExpanded',
  'persesSkillAlertDismissed',
  'logsTableSingleColumn',
  'logsTableShowKeys',
  'logsTableCompactRows',
  'logsTableWrapLines',
  'logsTableColumns',
  'metricsTableCompactRows',
  'metricsTableWrapLines',
  'traceTableCompactRows',
  'traceTableWrapLines',
  'traceTableColumns',
  'exploreTraceTableColumns',
  // Released global deny lists: read as a fallback and drained per table until empty.
  'logsTableHiddenColumns',
  'traceTableHiddenColumns',
] as const

export const normalizeUiConfig = (config: Partial<UiConfig>): Partial<UiConfig> => {
  const normalized: Partial<UiConfig> = {}
  UI_KEYS.forEach((key) => {
    if (config[key] !== undefined) (normalized as Record<string, unknown>)[key] = config[key]
  })
  return normalized
}
