import * as React from 'react'
import { Box, InputBase, Typography } from '@mui/material'
import { useDashboard } from '@perses-dev/dashboards'

export default function EditableDashboardTitle({ label }: { label: string }) {
  const { dashboard, setDashboard } = useDashboard()
  const title = dashboard.spec.display?.name?.trim() || dashboard.metadata.name
  const [draft, setDraft] = React.useState<string | null>(null)
  const finish = (value: string) => {
    const name = value.trim()
    setDraft(null)
    if (name && name !== title) {
      setDashboard({ ...dashboard, spec: { ...dashboard.spec, display: { ...dashboard.spec.display, name } } })
    }
  }
  if (draft !== null)
    return (
      <InputBase
        autoFocus
        fullWidth
        value={draft}
        inputProps={{ 'aria-label': label }}
        sx={{ typography: 'h2', minWidth: 0, borderBottom: 1, borderColor: 'primary.main' }}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.preventDefault()
            setDraft(null)
          }
          if (event.key === 'Enter') {
            event.preventDefault()
            finish(draft)
          }
        }}
      />
    )
  return (
    <Box
      component="button"
      type="button"
      aria-label={label}
      title={title}
      onClick={() => setDraft(title)}
      sx={{
        'display': 'flex',
        'alignItems': 'center',
        'gap': 1,
        'minWidth': 0,
        'border': 0,
        'p': 0,
        'background': 'transparent',
        'color': 'inherit',
        'cursor': 'pointer',
        '&:hover': { color: 'primary.main' },
      }}
    >
      <Typography component="span" variant="h2" noWrap>
        {title}
      </Typography>
      <Box
        component="svg"
        viewBox="0 0 24 24"
        aria-hidden
        sx={{ width: 16, height: 16, flexShrink: 0, fill: 'currentColor' }}
      >
        <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75z" />
      </Box>
    </Box>
  )
}
