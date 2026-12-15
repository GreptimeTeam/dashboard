import '@/perses-dashboard/react/app.css'
import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { SnackbarProvider } from '@perses-dev/components'
import Drawer from '@mui/material/Drawer'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { ReactRouterProvider } from '@perses-dev/plugin-system'
import Dashboard from '@/perses-dashboard/react/DashboardContainer'
import {
  WorkbenchProvider,
  WorkbenchContextType,
  PersesDashboardFile,
} from '@/perses-dashboard/react/WorkbenchProvider'
import {
  TraceModalPayload,
  isTraceModalPayload,
  parseTraceModalPayloadFromHref,
  TRACE_MODAL_LINK_PATH,
  TRACE_MODAL_MODE,
  TRACE_MODAL_SOURCE,
  TRACE_MODAL_VIEW,
} from '@/perses-dashboard/traceLink'

function buildTraceGanttFile(payload: TraceModalPayload): PersesDashboardFile {
  const { traceId, table = 'spans', database } = payload
  const escapedTraceId = traceId.replace(/'/g, "''")
  const escapedTable = table.replace(/"/g, '""')
  const fullTableName = database ? `"${database.replace(/"/g, '""')}"."${escapedTable}"` : `"${escapedTable}"`

  const traceGanttDashboard = {
    kind: 'Dashboard',
    metadata: {
      name: `trace-gantt-${traceId}`,
      project: 'default',
      version: 0,
    },
    spec: {
      display: {
        name: `Trace Gantt - ${traceId}`,
      },
      duration: '1h',
      refreshInterval: '30s',
      variables: [],
      layouts: [
        {
          kind: 'Grid',
          spec: {
            items: [
              {
                x: 0,
                y: 0,
                width: 24,
                height: 30,
                content: {
                  $ref: '#/spec/panels/traceGanttPanel',
                },
              },
            ],
          },
        },
      ],
      panels: {
        traceGanttPanel: {
          kind: 'Panel',
          spec: {
            display: {
              name: `Trace ${traceId}`,
            },
            plugin: {
              kind: 'TracingGanttChart',
              spec: {},
            },
            queries: [
              {
                kind: 'TraceQuery',
                spec: {
                  plugin: {
                    kind: 'GreptimeDBTraceQuery',
                    spec: {
                      datasource: {
                        kind: 'GreptimeDBDatasource',
                        name: 'sql-default',
                      },
                      query: `SELECT * FROM ${fullTableName} WHERE trace_id = '${escapedTraceId}' ORDER BY timestamp ASC`,
                    },
                  },
                },
              },
            ],
          },
        },
      },
      datasources: {},
    },
  }

  return {
    filename: `trace-gantt-${traceId}.json`,
    content: JSON.stringify(traceGanttDashboard),
    meta: {
      commit: {
        id: 'ephemeral',
      },
    },
  }
}

type DashboardData = WorkbenchContextType & React.ComponentProps<typeof Dashboard>

function StandaloneApp() {
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null)
  useEffect(() => {
    let currentName: string | undefined
    const handleMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'update-dashboard') {
        try {
          const data = event.data.data
          if (event.source !== window.parent || !data?.file) return
          if (data.name !== currentName) {
            currentName = data.name
            // A new dashboard starts with its own variable and time range defaults.
            window.history.replaceState(null, '', `${window.location.pathname}?name=${encodeURIComponent(data.name)}`)
          }
          setDashboardData(data)
        } catch (e) {
          console.error('[ReactDashboard] Failed to parse dashboard data:', e)
        }
      }
    }

    window.addEventListener('message', handleMessage)

    if (window.parent !== window) {
      window.parent.postMessage({ type: 'dashboard-iframe-ready' }, '*')
    }

    return () => window.removeEventListener('message', handleMessage)
  }, [])

  if (!dashboardData) {
    return (
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          height: '100vh',
          background: '#fff',
          fontFamily: 'sans-serif',
        }}
      >
        Loading Dashboard...
      </div>
    )
  }

  return <DashboardSession key={dashboardData.name} dashboardData={dashboardData} />
}

function DashboardSession({ dashboardData }: { dashboardData: DashboardData }) {
  const [traceModalPayload, setTraceModalPayload] = useState<TraceModalPayload | null>(null)
  const [traceModalFile, setTraceModalFile] = useState<PersesDashboardFile | null>(null)
  const isUnresolvedTemplateValue = (value?: string): boolean => {
    if (!value) return true
    return /^\$\{[^}]+\}$/.test(value.trim())
  }

  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      const anchor = target?.closest?.('a') as HTMLAnchorElement | null
      if (!anchor) return

      const href = anchor.getAttribute('href')
      if (!href) return

      let url: URL
      try {
        url = new URL(href, window.location.origin)
      } catch {
        return
      }

      // Intercept only our modal protocol path.
      if (url.pathname !== TRACE_MODAL_LINK_PATH) return

      const payload = parseTraceModalPayloadFromHref(href)
      if (!payload?.traceId) return

      const normalizedPayload = {
        ...payload,
        view: payload.view || TRACE_MODAL_VIEW,
        mode: payload.mode || TRACE_MODAL_MODE,
        source: payload.source || TRACE_MODAL_SOURCE,
      }

      // Only intercept when link explicitly opts into modal mode.
      if (payload.mode !== TRACE_MODAL_MODE) return

      if (!isTraceModalPayload(normalizedPayload)) return

      // Skip opening side view when table/database variables are still unresolved templates.
      if (isUnresolvedTemplateValue(normalizedPayload.table)) return
      if (normalizedPayload.database && isUnresolvedTemplateValue(normalizedPayload.database)) return

      event.preventDefault()
      event.stopPropagation()
      setTraceModalPayload(normalizedPayload)
      setTraceModalFile(buildTraceGanttFile(normalizedPayload))
    }

    document.addEventListener('click', handleDocumentClick, true)
    return () => document.removeEventListener('click', handleDocumentClick, true)
  }, [])

  const { file } = dashboardData
  const modalTraceId = traceModalPayload?.traceId || ''
  const modalDatabase = traceModalPayload?.database || dashboardData.database || ''
  const closeTraceModal = () => {
    setTraceModalPayload(null)
    setTraceModalFile(null)
  }

  return (
    <SnackbarProvider anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}>
      <WorkbenchProvider
        database={dashboardData.database || ''}
        username={dashboardData.username || ''}
        password={dashboardData.password || ''}
        authHeader={dashboardData.authHeader || 'Authorization'}
        name={dashboardData.name || ''}
        file={file}
        instance={dashboardData.instance || ''}
        timezone={dashboardData.timezone || ''}
      >
        <BrowserRouter>
          <ReactRouterProvider>
            <Routes>
              <Route
                path="*"
                element={
                  <Dashboard
                    dashboardEditable={dashboardData.dashboardEditable}
                    toolbarLabels={dashboardData.toolbarLabels}
                  />
                }
              />
            </Routes>
            <Drawer
              className="trace-gantt-sidepanel"
              anchor="right"
              open={Boolean(traceModalPayload && traceModalFile)}
              onClose={closeTraceModal}
              ModalProps={{ keepMounted: true }}
              PaperProps={{
                sx: {
                  width: '80vw',
                  maxWidth: '100vw',
                  borderLeft: '1px solid #e5e7eb',
                  boxShadow: '-8px 0 24px rgba(0, 0, 0, 0.12)',
                  display: 'flex',
                  flexDirection: 'column',
                },
              }}
            >
              {traceModalPayload && traceModalFile ? (
                <>
                  <div
                    style={{
                      height: '48px',
                      borderBottom: '1px solid #f0f0f0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '0 12px',
                      fontSize: '14px',
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    <span>{`Trace Gantt - ${modalTraceId}`}</span>
                    <button
                      type="button"
                      onClick={closeTraceModal}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        fontSize: '16px',
                        lineHeight: 1,
                      }}
                    >
                      ×
                    </button>
                  </div>
                  <div style={{ flex: 1, minHeight: 0 }}>
                    <WorkbenchProvider
                      database={modalDatabase}
                      username={dashboardData.username || ''}
                      password={dashboardData.password || ''}
                      authHeader={dashboardData.authHeader || 'Authorization'}
                      name={traceModalFile.filename}
                      file={traceModalFile}
                      instance={dashboardData.instance || ''}
                      timezone={dashboardData.timezone || ''}
                    >
                      <Dashboard dashboardEditable={false} controlEditableBodyClass={false} />
                    </WorkbenchProvider>
                  </div>
                </>
              ) : null}
            </Drawer>
          </ReactRouterProvider>
        </BrowserRouter>
      </WorkbenchProvider>
    </SnackbarProvider>
  )
}

const rootElement = document.getElementById('react-root')
if (rootElement) {
  const root = ReactDOM.createRoot(rootElement)
  root.render(<StandaloneApp />)
}
