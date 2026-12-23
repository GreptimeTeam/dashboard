export function stripJsonExtension(name: string) {
  return name.replace(/\.json$/, '')
}

export function frameSession() {
  return new URLSearchParams(window.location.search).get('session') ?? ''
}

export function isFrameMessage(event: MessageEvent, source: Window | null | undefined, session: string) {
  return (
    !!source && event.source === source && event.origin === window.location.origin && event.data?.session === session
  )
}

export function dashboardTitle(content: string, fallback: string): string {
  try {
    const data = JSON.parse(content)
    return data.spec?.display?.name?.trim() || data.metadata?.name || fallback
  } catch {
    return fallback
  }
}
