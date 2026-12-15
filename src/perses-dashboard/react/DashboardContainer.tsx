import * as React from 'react'
import {
  DashboardResource,
  EphemeralDashboardResource,
  DEFAULT_DASHBOARD_DURATION,
  DEFAULT_REFRESH_INTERVAL,
} from '@perses-dev/core'
import { ChartsProvider, TimeZoneProvider, generateChartsTheme, getTheme } from '@perses-dev/components'
import { useTimeZoneParams } from '@perses-dev/plugin-system'
import { createTheme, ThemeProvider, GlobalStyles } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { QueryParamProvider } from 'use-query-params'
import { ReactRouter6Adapter } from 'use-query-params/adapters/react-router-6'
import HelperDashboardView from './DashboardView'
import type { DashboardToolbarLabels } from './DashboardTitleToolbar'
import { useWorkbenchContext } from './WorkbenchProvider'
import { SnapshotDashboardShell, getSnapshotViewRemountKey } from './SnapshotViewDashboard'
import { isSnapshotDashboard } from '../snapshot/isSnapshotDashboard'
import { isSnapshotDashboardContent } from '../snapshot/isSnapshotDashboardContent'
import DASHBOARD_TOKENS from './Dashboard.styles'
import getPersesDashboardLayoutStyles, { getPersesDashboardComponents } from './theme/persesDashboardTheme'
import { getGptTablePalette, getPersesTableComponents, getPersesTableGlobalStyles } from './theme/persesTableTheme'
import { ensureTraceTableLinks } from '../traceLink'
import { toIanaTimezone } from '../../utils/timezone'
import dashboardPlaceholderIdentity from './dashboard-placeholder-identity'

/**
 * ViewDashboard wraps panels in its own TimeZoneProvider fed by the `?tz=` query param
 * (default `local`), which shadows any outer provider. Push the global setting into that
 * param whenever it changes; the in-dashboard timezone picker can still override it locally.
 */
function TimeZoneParamSync({ timeZone }: { timeZone: string }) {
  // No fallback here: an absent `tz` must read as Perses' own default (`local`), not the target.
  const { timeZone: current, setTimeZone } = useTimeZoneParams('local')
  const currentRef = React.useRef(current)
  currentRef.current = current

  React.useEffect(() => {
    if (currentRef.current !== timeZone) setTimeZone(timeZone)
  }, [timeZone, setTimeZone])

  return null
}

const PLACEHOLDER_PREFIXES = new Set(['query', 'variable'])

function usesDashboardPlaceholder(queryKey: readonly unknown[] | undefined): boolean {
  const prefix = queryKey?.[0]
  return typeof prefix === 'string' && PLACEHOLDER_PREFIXES.has(prefix)
}

function createBaseQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        retry: 0,
      },
    },
  })
}

/**
 * A refresh builds a new query key (time range, step, and expanded variable values), so react-query treats it as a
 * query with no data and the panel draws a skeleton. `useQueries` also cannot use `keepPreviousData`: observers match
 * by query hash, and a new key has no previous data.
 *
 * Remember the last success for the same query definition and show it until the new request returns. Time range and
 * variable values are not part of that identity. Snapshot dashboards use the base client and do not keep this cache.
 */
function createDashboardQueryClient(snapshot: boolean) {
  const client = createBaseQueryClient()

  if (snapshot) return { client, dispose: () => client.clear() }

  const lastSuccessData = new Map<string, unknown>()
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success' && usesDashboardPlaceholder(event.query.queryKey)) {
      lastSuccessData.set(dashboardPlaceholderIdentity(event.query.queryKey), event.query.state.data)
    }
  })

  const defaultQueryOptions = client.defaultQueryOptions.bind(client)
  client.defaultQueryOptions = (options) => {
    const defaulted = defaultQueryOptions(options)
    if (defaulted.queryKey && usesDashboardPlaceholder(defaulted.queryKey) && defaulted.placeholderData === undefined) {
      const identity = dashboardPlaceholderIdentity(defaulted.queryKey)
      defaulted.placeholderData = (() => lastSuccessData.get(identity)) as any
    }
    return defaulted
  }

  return {
    client,
    dispose() {
      unsubscribe()
      client.clear()
      lastSuccessData.clear()
    },
  }
}

interface DashboardProps {
  dashboardEditable?: boolean
  controlEditableBodyClass?: boolean
  toolbarLabels?: DashboardToolbarLabels
}

export default function Dashboard(props: DashboardProps = {}) {
  const { name, file, timezone } = useWorkbenchContext()
  const persesTimeZone = React.useMemo(() => toIanaTimezone(timezone), [timezone])
  const dashboardEditable = props.dashboardEditable ?? false
  const controlEditableBodyClass = props.controlEditableBodyClass ?? true
  const [saveRefreshToken, setSaveRefreshToken] = React.useState(0)

  React.useEffect(() => {
    if (!controlEditableBodyClass) return undefined
    const { body } = document
    if (dashboardEditable) {
      body.classList.add('dashboard-editable')
    } else {
      body.classList.remove('dashboard-editable')
    }
    return () => {
      body.classList.remove('dashboard-editable')
    }
  }, [dashboardEditable, controlEditableBodyClass])

  React.useEffect(() => {
    const { error: originalConsoleError } = console
    const errorHandler = (event: ErrorEvent): void => {
      const { error } = event
      if (
        error &&
        error.message &&
        typeof error.message === 'string' &&
        (error.message.includes('offsetWidth') || error.message.includes('Cannot read properties of null'))
      ) {
        const stack = error.stack || ''
        if (stack.includes('TooltipHTMLContent') || stack.includes('TooltipView')) {
          event.stopPropagation()
        }
      }
    }

    console.error = (...args: any[]): void => {
      const errorMsg = args[0]?.toString() || ''
      if (
        errorMsg.includes('offsetWidth') &&
        (errorMsg.includes('TooltipHTMLContent') || errorMsg.includes('TooltipView'))
      ) {
        return
      }
      originalConsoleError.apply(console, args)
    }

    window.addEventListener('error', errorHandler, true)

    return () => {
      window.removeEventListener('error', errorHandler, true)
      console.error = originalConsoleError
    }
  }, [])

  const baseTheme = getTheme('light')

  const muiTheme = createTheme(baseTheme, {
    typography: {
      fontFamily: DASHBOARD_TOKENS.fonts.sans,
      h6: { fontWeight: 700, letterSpacing: '-0.01em' },
      subtitle1: { fontWeight: 600 },
      body2: { color: DASHBOARD_TOKENS.colors.textSecondary },
    },
    palette: {
      mode: 'light',
      // Match Arco primary palette: main-dark idle, purple hover (arco-theme.less)
      primary: {
        main: DASHBOARD_TOKENS.colors.controlAccent,
        light: DASHBOARD_TOKENS.colors.controlAccentHover,
        dark: DASHBOARD_TOKENS.colors.controlAccentActive,
        contrastText: '#ffffff',
      },
      background: {
        // Use paper (white) for component-level backgrounds (Legend, Dialog, Popover, etc.)
        // The page/body warm gray (#f9f8f7) is applied separately via GlobalStyles
        default: DASHBOARD_TOKENS.colors.paper,
        paper: DASHBOARD_TOKENS.colors.paper,
      },
      divider: DASHBOARD_TOKENS.colors.divider,
      text: {
        primary: DASHBOARD_TOKENS.colors.textPrimary,
        secondary: DASHBOARD_TOKENS.colors.textSecondary,
      },
      gpt: {
        table: getGptTablePalette(),
      },
    },
    shape: { borderRadius: 4 },
    components: {
      MuiPaper: {
        styleOverrides: {
          root: {
            boxShadow: DASHBOARD_TOKENS.shadows.soft,
            border: `1px solid ${DASHBOARD_TOKENS.colors.dividerDark}`,
            borderRadius: 4,
            // backgroundColor intentionally omitted — palette.background.paper already provides white.
            // Explicitly setting it here would override MuiAppBar's transparent background.
            backgroundImage: 'none',
          },
        },
      },
      MuiTypography: {
        styleOverrides: {
          h3: {
            'fontFamily': DASHBOARD_TOKENS.fonts.sans,
            'fontWeight': 600,
            'letterSpacing': '-0.02em',
            'fontFeatureSettings': "'tnum' 1",
            'color': `${DASHBOARD_TOKENS.colors.textPrimary} !important`,
            'display': 'flex',
            'alignItems': 'baseline',
            'justifyContent': 'center',
            // Inside table cells: compact inline style
            '.MuiTableCell-root &': {
              display: 'block',
              textAlign: 'inherit',
              fontSize: '14px',
              fontWeight: DASHBOARD_TOKENS.fonts.weightMedium,
              color: 'inherit',
              lineHeight: 'inherit',
              letterSpacing: 0,
              padding: 0,
              margin: 0,
            },
            // Unit/label spans (not bold) next to the stat value
            '&:not(.MuiTableCell-root *) :not(b):not(strong)': {
              fontSize: '0.55em',
              fontWeight: 400,
              color: DASHBOARD_TOKENS.colors.textSecondary,
              marginLeft: '4px',
              letterSpacing: 0,
            },
          },
          h2: {
            color: `${DASHBOARD_TOKENS.colors.textPrimary} !important`,
            fontWeight: 600,
            letterSpacing: '-0.02em',
          },
          h6: {
            'fontSize': '14px',
            'fontWeight': 600,
            'color': DASHBOARD_TOKENS.colors.textSecondary,
            'marginBottom': '16px',
            'marginTop': '40px',
            'display': 'flex',
            'alignItems': 'center',
            'textTransform': 'none',
            'letterSpacing': '-0.01em',
            // Decorative horizontal rule after the heading text
            '&::after': {
              content: '""',
              flex: 1,
              height: '1px',
              background: DASHBOARD_TOKENS.colors.dividerDark,
              marginLeft: '12px',
            },
          },
          subtitle1: {
            color: DASHBOARD_TOKENS.colors.textSecondary,
            fontSize: '13px',
            fontWeight: 600,
            letterSpacing: '0.01em',
            lineHeight: 1.4,
            minHeight: 'auto',
            textTransform: 'none',
          },
        },
      },
      MuiCardContent: {
        styleOverrides: {
          root: {
            'display': 'flex',
            'flexDirection': 'column',
            'flex': 1,
            'overflow': 'hidden',
            '& > .MuiStack-root': {
              flex: 1,
              height: '100%',
              minHeight: 0,
              overflow: 'visible',
            },
          },
        },
      },
      MuiCardHeader: {
        styleOverrides: {
          root: {
            '& .MuiTypography-root': {
              color: DASHBOARD_TOKENS.colors.textSecondary,
              fontSize: '13px',
              fontWeight: 600,
              letterSpacing: '0.01em',
              lineHeight: 1.4,
              minHeight: 'auto',
              textTransform: 'none',
            },
          },
        },
      },
      ...getPersesDashboardComponents(),
      ...getPersesTableComponents(),
      MuiListItem: {
        styleOverrides: {
          root: {
            backgroundColor: 'transparent',
          },
        },
      },
      MuiListItemText: {
        styleOverrides: {
          root: {
            '& .MuiTypography-root': {
              fontSize: '11px',
              color: DASHBOARD_TOKENS.colors.textSecondary,
            },
          },
        },
      },
      MuiButton: {
        defaultProps: {
          disableElevation: true,
        },
        styleOverrides: {
          root: {
            transition: 'all 0.2s ease',
            fontWeight: 600,
          },
          contained: {
            'color': '#ffffff',
            'backgroundColor': DASHBOARD_TOKENS.colors.controlAccent,
            'border': `1px solid ${DASHBOARD_TOKENS.colors.controlAccent}`,
            '&:hover': {
              backgroundColor: DASHBOARD_TOKENS.colors.controlAccentHover,
              borderColor: DASHBOARD_TOKENS.colors.controlAccentHover,
            },
            '&:active': {
              backgroundColor: DASHBOARD_TOKENS.colors.controlAccentActive,
              borderColor: DASHBOARD_TOKENS.colors.controlAccentActive,
            },
          },
          outlined: {
            'color': DASHBOARD_TOKENS.colors.controlAccent,
            'borderColor': DASHBOARD_TOKENS.colors.controlBorder,
            '&:hover': {
              color: DASHBOARD_TOKENS.colors.controlAccentHover,
              borderColor: DASHBOARD_TOKENS.colors.controlAccentHover,
              backgroundColor: DASHBOARD_TOKENS.colors.brandHover,
            },
          },
          text: {
            'color': DASHBOARD_TOKENS.colors.controlAccent,
            '&:hover': {
              color: DASHBOARD_TOKENS.colors.controlAccentHover,
              backgroundColor: DASHBOARD_TOKENS.colors.brandHover,
            },
          },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            'color': DASHBOARD_TOKENS.colors.controlAccent,
            'transition': 'all 0.2s ease',
            '&:hover': {
              color: DASHBOARD_TOKENS.colors.controlAccentHover,
              backgroundColor: DASHBOARD_TOKENS.colors.brandHover,
            },
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            'color': DASHBOARD_TOKENS.colors.controlAccent,
            '& .MuiOutlinedInput-notchedOutline': {
              borderColor: DASHBOARD_TOKENS.colors.controlBorder,
              transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
            },
            '&:hover:not(.Mui-focused) .MuiOutlinedInput-notchedOutline': {
              borderColor: DASHBOARD_TOKENS.colors.controlAccent,
            },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
              borderColor: DASHBOARD_TOKENS.colors.controlAccentHover,
              boxShadow: `0 0 0 3px ${DASHBOARD_TOKENS.colors.brandBase}`,
            },
            '&.Mui-focused': {
              backgroundColor: DASHBOARD_TOKENS.colors.brandBase,
            },
          },
        },
      },
      MuiInputLabel: {
        styleOverrides: {
          root: {
            '&.Mui-focused': {
              color: DASHBOARD_TOKENS.colors.controlAccentHover,
            },
          },
        },
      },
      MuiCheckbox: {
        styleOverrides: {
          root: {
            'color': DASHBOARD_TOKENS.colors.controlAccent,
            '&:hover': {
              backgroundColor: DASHBOARD_TOKENS.colors.brandHover,
            },
            '&.Mui-checked': {
              'color': DASHBOARD_TOKENS.colors.controlAccent,
              '&:hover': {
                color: DASHBOARD_TOKENS.colors.controlAccentHover,
              },
            },
          },
        },
      },
      MuiRadio: {
        styleOverrides: {
          root: {
            'color': DASHBOARD_TOKENS.colors.controlAccent,
            '&:hover': {
              backgroundColor: DASHBOARD_TOKENS.colors.brandHover,
            },
            '&.Mui-checked': {
              'color': DASHBOARD_TOKENS.colors.controlAccent,
              '&:hover': {
                color: DASHBOARD_TOKENS.colors.controlAccentHover,
              },
            },
          },
        },
      },
      MuiSwitch: {
        styleOverrides: {
          switchBase: {
            '&.Mui-checked': {
              'color': DASHBOARD_TOKENS.colors.controlAccentHover,
              '&:hover': {
                backgroundColor: DASHBOARD_TOKENS.colors.brandHover,
              },
              '& + .MuiSwitch-track': {
                backgroundColor: DASHBOARD_TOKENS.colors.controlAccentHover,
                opacity: 1,
              },
              '&:hover + .MuiSwitch-track': {
                backgroundColor: DASHBOARD_TOKENS.colors.controlAccentActive,
              },
            },
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            'color': DASHBOARD_TOKENS.colors.textSecondary,
            'fontWeight': 600,
            'textTransform': 'none',
            '&.Mui-selected': {
              color: DASHBOARD_TOKENS.colors.controlAccent,
            },
            '&:hover': {
              color: DASHBOARD_TOKENS.colors.controlAccentHover,
            },
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          indicator: {
            backgroundColor: DASHBOARD_TOKENS.colors.controlAccentHover,
          },
        },
      },
      MuiLink: {
        styleOverrides: {
          root: {
            'color': DASHBOARD_TOKENS.colors.controlAccentHover,
            '&:hover': {
              color: DASHBOARD_TOKENS.colors.controlAccentActive,
            },
          },
        },
      },
      MuiSelect: {
        styleOverrides: {
          select: {
            backgroundColor: 'transparent',
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            'backgroundColor': DASHBOARD_TOKENS.colors.brandHover,
            'borderRadius': '4px',
            'height': '24px',
            // Chips inside AppBar (variable dropdowns) use paper bg
            '.MuiAppBar-root &': {
              backgroundColor: DASHBOARD_TOKENS.colors.paper,
            },
          },
          label: {
            fontFamily: DASHBOARD_TOKENS.fonts.mono,
            fontSize: '11px',
          },
        },
      },
      MuiAppBar: {
        styleOverrides: {
          root: {
            'border': 'none',
            'boxShadow': 'none',
            // Sticky/fixed appbar gets a subtle frosted-glass effect
            '&.mui-fixed': {
              backgroundColor: 'rgba(250, 250, 250, 0.9)',
              backdropFilter: 'blur(8px)',
              borderBottom: `1px solid ${DASHBOARD_TOKENS.colors.dividerDark}`,
            },
            // Inputs inside AppBar use paper background when focused
            '& .MuiOutlinedInput-root.Mui-focused, & .MuiInputBase-root:has(.MuiSelect-select:focus)': {
              backgroundColor: DASHBOARD_TOKENS.colors.paper,
            },
          },
        },
      },
    },
  })

  const chartsTheme = generateChartsTheme(muiTheme, {
    legend: {
      backgroundColor: 'transparent',
    },
    thresholds: {
      defaultColor: DASHBOARD_TOKENS.colors.normal,
      palette: [DASHBOARD_TOKENS.colors.warning, DASHBOARD_TOKENS.colors.warning, '#ef4444'],
    },
    noDataOption: {
      title: {
        show: true,
        text: 'No data',
        left: 'center',
        top: 'center',
        textStyle: {
          color: DASHBOARD_TOKENS.colors.textMuted,
          fontSize: 15,
          fontWeight: 500,
        },
      },
      xAxis: { show: false },
      yAxis: { show: false },
    },
    echartsTheme: {
      textStyle: {
        color: DASHBOARD_TOKENS.colors.textPrimary,
      },
      grid: {
        borderColor: DASHBOARD_TOKENS.colors.dividerDark,
      },
      categoryAxis: {
        axisLine: { show: true, lineStyle: { color: DASHBOARD_TOKENS.colors.dividerDark } },
        splitLine: {
          show: true,
          lineStyle: {
            color: DASHBOARD_TOKENS.colors.divider,
            width: 1,
            type: 'solid',
            opacity: 0.8,
          },
        },
      },
      valueAxis: {
        axisLine: { show: true, lineStyle: { color: DASHBOARD_TOKENS.colors.dividerDark } },
        splitLine: {
          show: true,
          lineStyle: {
            color: DASHBOARD_TOKENS.colors.divider,
            width: 1,
            type: 'solid',
            opacity: 0.8,
          },
        },
      },
      timeAxis: {
        axisLine: { show: true, lineStyle: { color: DASHBOARD_TOKENS.colors.dividerDark } },
        splitLine: {
          show: true,
          lineStyle: {
            color: DASHBOARD_TOKENS.colors.divider,
            width: 1,
            type: 'solid',
            opacity: 0.8,
          },
        },
      },
      line: {
        smooth: true,
        width: 2,
      },
    },
  } as any)

  const [{ client: queryClient, dispose }] = React.useState(() =>
    createDashboardQueryClient(isSnapshotDashboardContent(file.content))
  )
  React.useEffect(
    () => () => {
      // Child query observers schedule cache timers as they unsubscribe during unmount.
      // Clear the client after those cleanups and any cancelled fetches have settled.
      void queryClient.cancelQueries().then(dispose)
    },
    [queryClient, dispose]
  )

  const [saveLifetime] = React.useState(() => new AbortController())
  React.useEffect(() => () => saveLifetime.abort(), [saveLifetime])

  const save = React.useCallback(
    async (dashboardJSON: DashboardResource | EphemeralDashboardResource): Promise<boolean> => {
      return new Promise((resolve, reject) => {
        const requestId = `save-${Date.now()}-${Math.random()}`
        const normalizedDashboardJSON = ensureTraceTableLinks(dashboardJSON)

        const cleanup = () => {
          clearTimeout(timeout)
          window.removeEventListener('message', handleMessage)
          saveLifetime.signal.removeEventListener('abort', onAbort)
        }
        const onAbort = () => {
          cleanup()
          reject(new Error('Dashboard closed during save'))
        }
        const handleMessage = (event: MessageEvent) => {
          if (event.data.type === 'save-dashboard-response' && event.data.requestId === requestId) {
            cleanup()
            if (event.data.success) {
              setSaveRefreshToken((prev) => prev + 1)
              resolve(true)
            } else {
              reject(new Error(event.data.error || 'Save failed'))
            }
          }
        }

        const timeout = window.setTimeout(() => {
          cleanup()
          reject(new Error('Save request timeout'))
        }, 30000)
        saveLifetime.signal.addEventListener('abort', onAbort)
        window.addEventListener('message', handleMessage)

        if (window.parent !== window) {
          window.parent.postMessage(
            {
              type: 'save-dashboard-request',
              requestId,
              data: {
                dashboardJSON: normalizedDashboardJSON,
                name,
                commitId: file.meta?.commit?.id || '',
              },
            },
            '*'
          )
        } else {
          cleanup()
          reject(new Error('Not in iframe context'))
        }
      })
    },
    [name, file, saveLifetime]
  )

  const INIT_DATA: DashboardResource = React.useMemo(
    () => ({
      kind: 'Dashboard',
      metadata: {
        name: name.split('.')[0],
        project: 'default',
        version: 0,
      },
      spec: {
        display: {
          name: name.split('.')[0],
        },
        duration: DEFAULT_DASHBOARD_DURATION,
        refreshInterval: DEFAULT_REFRESH_INTERVAL,
        variables: [],
        layouts: [],
        panels: {},
      },
    }),
    [name]
  )

  const parsedDashboard = React.useMemo(() => {
    try {
      const data = ensureTraceTableLinks(JSON.parse(file.content) || INIT_DATA)

      if (data.spec?.panels) {
        Object.values(data.spec.panels).forEach((panel: any) => {
          if (panel.spec?.plugin?.kind === 'TimeSeriesChart') {
            if (panel.spec?.yAxis?.format?.unit === 'percent-decimal' && panel.spec?.yAxis?.max === undefined) {
              if (!panel.spec.yAxis) {
                panel.spec.yAxis = {}
              }
              panel.spec.yAxis.max = 1
            }

            if (panel.spec?.thresholds && (!panel.spec.thresholds.steps || panel.spec.thresholds.steps.length === 0)) {
              delete panel.spec.thresholds
            }
          }
        })
      }

      return { data, error: null as Error | null }
    } catch (error) {
      return {
        data: null,
        error: error instanceof Error ? error : new Error(String(error)),
      }
    }
  }, [INIT_DATA, file.content])

  const snapshotMode = isSnapshotDashboard(parsedDashboard.data ?? undefined)

  if (parsedDashboard.error || !parsedDashboard.data) {
    return (
      <div style={{ padding: '20px', color: 'red' }}>
        <h3>Error parsing dashboard JSON</h3>
        <pre>{String(parsedDashboard.error)}</pre>
      </div>
    )
  }

  const { data } = parsedDashboard

  const effectiveReadonly = !dashboardEditable || snapshotMode
  const dashboardViewKey = snapshotMode
    ? getSnapshotViewRemountKey(data, saveRefreshToken)
    : `${data.metadata.name}-${saveRefreshToken}`

  const dashboardView = (
    <HelperDashboardView
      key={dashboardViewKey}
      dashboardResource={data}
      onSave={snapshotMode ? undefined : save}
      isReadonly={effectiveReadonly}
      isSnapshotMode={snapshotMode}
      isEditing={false}
      isCreating={false}
      toolbarLabels={snapshotMode ? undefined : props.toolbarLabels}
    />
  )

  return (
    <ThemeProvider theme={muiTheme}>
      <QueryClientProvider client={queryClient}>
        <QueryParamProvider adapter={ReactRouter6Adapter}>
          <ChartsProvider chartsTheme={chartsTheme}>
            <TimeZoneProvider timeZone={persesTimeZone}>
              <TimeZoneParamSync timeZone={persesTimeZone} />
              <GlobalStyles
                styles={{
                  ...getPersesDashboardLayoutStyles(),
                  ...getPersesTableGlobalStyles(),
                  'html, body, #root, [data-reactroot]': {
                    backgroundColor: DASHBOARD_TOKENS.colors.background,
                    margin: 0,
                  },
                  // Title row is always visible. Readonly / dashboard-editable only
                  // toggles Perses Edit — not the title or snapshot actions.
                  '[data-testid="dashboard-toolbar"]': {
                    'paddingBottom': '12px',
                    'borderBottom': `1px solid ${DASHBOARD_TOKENS.colors.dividerDark}`,
                    'marginBottom': '8px',
                    '& .MuiButton-root, & .MuiIconButton-root': {
                      height: '100%',
                    },
                    '& > .MuiBox-root:first-of-type': {
                      display: 'flex',
                    },
                  },
                  '[data-testid="dashboard-toolbar"] > .MuiBox-root:first-of-type:has(.gpt-dashboard-toolbar-actions) > .MuiStack-root:empty':
                    {
                      display: 'none',
                    },
                  'body:not(.dashboard-editable) [data-testid="dashboard-toolbar"] > .MuiBox-root:first-of-type button:has(.MuiButton-startIcon)':
                    {
                      display: 'none',
                    },
                  'body:not(.dashboard-editable) [data-testid="dashboard-toolbar"] > .MuiBox-root:first-of-type > .MuiStack-root:has(button:has(.MuiButton-startIcon))':
                    {
                      display: 'none',
                    },
                  'body.dashboard-editable [data-testid="dashboard-toolbar"] > .MuiBox-root:first-of-type:has(.gpt-dashboard-toolbar-actions) > .MuiStack-root:last-of-type':
                    {
                      marginLeft: '0 !important',
                    },
                  // Panel group header hover
                  '[data-testid="panel-group-header"]': {
                    'backgroundColor': 'transparent',
                    'transition': 'background-color 0.2s ease',
                    'marginBottom': '4px',
                    'borderRadius': '4px',
                    '& .MuiTypography-root': {
                      fontWeight: 600,
                      color: DASHBOARD_TOKENS.colors.textSecondary,
                      fontSize: '14px',
                    },
                    '&:hover': {
                      backgroundColor: DASHBOARD_TOKENS.colors.brandHover,
                    },
                  },
                  // Variable filter bar layout.
                  // The AppBar inside uses color="inherit" + sx={{ backgroundColor: 'inherit' }} from perses,
                  // so sx overrides our styleOverrides. Use a higher-specificity selector (0,2,0) to win.
                  '[data-testid="variable-list"] .MuiAppBar-root': {
                    backgroundColor: 'transparent',
                  },
                  '[data-testid="variable-list"] .MuiAppBar-root.mui-fixed': {
                    zIndex: 1100,
                    backgroundColor: 'rgba(250, 250, 250, 0.95)',
                    backdropFilter: 'blur(8px)',
                    borderBottom: `1px solid ${DASHBOARD_TOKENS.colors.dividerDark}`,
                  },
                  '[data-testid="variable-list"]': {
                    display: 'flex',
                    gap: '12px',
                    alignItems: 'center',
                  },
                }}
              />
              {snapshotMode ? (
                <SnapshotDashboardShell dashboard={data}>{dashboardView}</SnapshotDashboardShell>
              ) : (
                dashboardView
              )}
            </TimeZoneProvider>
          </ChartsProvider>
        </QueryParamProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}
