<template lang="pug">
iframe.perses-dashboard-iframe(ref="dashboardIframe" :src="iframeSrc")
</template>

<script lang="ts" setup name="PersesDashboardIframe">
  import { stripJsonExtension, isFrameMessage } from '@/perses-dashboard/identity'
  import type { PersesDashboardFile } from '@/perses-dashboard/react/WorkbenchProvider'
  import { useAppStore } from '@/store'

  interface SavePayload {
    dashboardJSON: unknown
    name: string
    commitId?: string
  }

  interface CreateSnapshotResult {
    dashboard: unknown
    skipped: Array<{
      panelId: string
      panelName?: string
      queryIndex: number
      queryKind: string
      reason?: string
      error?: string
    }>
    debug?: unknown
    snapshotData?: unknown
  }

  interface Props {
    name: string
    sessionId: string
    file: PersesDashboardFile | null | undefined
    dashboardEditable?: boolean
    database?: string
    username?: string
    password?: string
    authHeader?: string
    instance?: string
    toolbarLabels?: {
      rename: string
      saveSnapshot: string
      exportSnapshot: string
    }
    onSave?: (payload: SavePayload) => Promise<void>
  }

  const props = withDefaults(defineProps<Props>(), {
    dashboardEditable: false,
    database: undefined,
    username: undefined,
    password: undefined,
    authHeader: undefined,
    instance: undefined,
    toolbarLabels: undefined,
    onSave: undefined,
  })

  const emit = defineEmits<{
    editMode: [editing: boolean]
    toolbarAction: [action: 'saveSnapshot' | 'exportSnapshotJson']
  }>()

  const appStore = useAppStore()

  const dashboardIframe = ref<HTMLIFrameElement | null>(null)
  let readyIdentity: string | null = null

  // selectedId changes even when two dashboards share a name; use it to identify this iframe load.
  const frameIdentity = computed(() => JSON.stringify([props.name, props.sessionId]))
  const iframeSrc = computed(
    () =>
      `${import.meta.env.BASE_URL}dashboard.html?name=${encodeURIComponent(props.name)}&session=${encodeURIComponent(
        props.sessionId
      )}`
  )

  const createEmptyDashboard = () => {
    const dashboardName = stripJsonExtension(props.name) || 'empty-dashboard'
    return {
      kind: 'Dashboard',
      metadata: {
        name: dashboardName,
        project: 'default',
        version: 0,
      },
      spec: {
        display: {
          name: dashboardName,
        },
        duration: '1h',
        refreshInterval: '30s',
        variables: [],
        layouts: [],
        panels: {},
      },
    }
  }

  const sendDashboardData = () => {
    const iframe = dashboardIframe.value
    if (iframe?.contentWindow && readyIdentity === frameIdentity.value) {
      let fileData = props.file
      if (!fileData || !fileData.content || fileData.content.trim() === '') {
        const emptyDashboard = createEmptyDashboard()
        fileData = {
          content: JSON.stringify(emptyDashboard),
          filename: props.name || 'empty-dashboard.json',
          meta: props.file?.meta,
        }
      }

      const dashboardData = JSON.parse(
        JSON.stringify({
          database: props.database ?? appStore.database,
          username: props.username ?? appStore.username,
          password: props.password ?? appStore.password,
          authHeader: props.authHeader ?? appStore.authHeader ?? 'Authorization',
          name: props.name,
          session: props.sessionId,
          file: fileData,
          instance: props.instance ?? '',
          timezone: appStore.userTimezone ?? '',
          dashboardEditable: props.dashboardEditable,
          toolbarLabels: props.toolbarLabels,
        })
      )

      iframe.contentWindow.postMessage(
        {
          type: 'update-dashboard',
          data: dashboardData,
        },
        window.location.origin
      )
    }
  }

  watch(
    [
      () => appStore.database,
      () => appStore.username,
      () => appStore.password,
      () => appStore.authHeader,
      () => appStore.userTimezone,
      () => props.name,
      () => props.sessionId,
      () => props.file,
      () => props.dashboardEditable,
      () => props.database,
      () => props.username,
      () => props.password,
      () => props.authHeader,
      () => props.instance,
      () => props.toolbarLabels,
    ],
    () => {
      sendDashboardData()
    },
    { deep: true }
  )

  const handleMessage = async (event: MessageEvent) => {
    if (!isFrameMessage(event, dashboardIframe.value?.contentWindow, props.sessionId)) return
    if (event.data.type === 'dashboard-iframe-ready') {
      const iframe = dashboardIframe.value
      if (
        iframe &&
        event.source === iframe.contentWindow &&
        event.data.name === props.name &&
        event.data.session === props.sessionId
      ) {
        readyIdentity = frameIdentity.value
        sendDashboardData()
      }
      return
    }

    if (event.data.type === 'dashboard-edit-mode') {
      emit('editMode', event.data.isEditMode === true)
      return
    }
    if (event.data.type === 'perses-toolbar-action') {
      const { action } = event.data
      if (action === 'saveSnapshot' || action === 'exportSnapshotJson') {
        emit('toolbarAction', action)
      }
      return
    }

    if (event.data.type === 'save-dashboard-request') {
      const { requestId, data, session } = event.data
      if (!data || typeof requestId !== 'string' || !props.dashboardEditable || readyIdentity !== frameIdentity.value)
        return
      const requestFileName = data.name || props.name
      if (requestFileName !== props.name) return

      try {
        if (!props.onSave) {
          throw new Error('onSave is not provided')
        }

        const payload: SavePayload = {
          dashboardJSON: data.dashboardJSON,
          name: data.name || props.name,
          commitId: data.commitId || '',
        }

        await props.onSave(payload)

        if (dashboardIframe.value?.contentWindow) {
          dashboardIframe.value.contentWindow.postMessage(
            {
              type: 'save-dashboard-response',
              session,
              requestId,
              success: true,
            },
            window.location.origin
          )
        }
      } catch (error) {
        if (dashboardIframe.value?.contentWindow) {
          dashboardIframe.value.contentWindow.postMessage(
            {
              type: 'save-dashboard-response',
              session,
              requestId,
              success: false,
              error: error instanceof Error ? error.message : String(error),
            },
            window.location.origin
          )
        }
      }
    }
  }

  const requestCreateSnapshot = (snapshotName?: string): Promise<CreateSnapshotResult> => {
    return new Promise((resolve, reject) => {
      if (!dashboardIframe.value?.contentWindow) {
        reject(new Error('Dashboard iframe is not ready'))
        return
      }

      const requestId = `snapshot-${Date.now()}-${Math.random()}`
      let timeout: number | undefined

      const handleResponse = (event: MessageEvent) => {
        if (!isFrameMessage(event, dashboardIframe.value?.contentWindow, props.sessionId)) return
        if (event.data?.type !== 'create-snapshot-response' || event.data?.requestId !== requestId) return

        window.clearTimeout(timeout)
        window.removeEventListener('message', handleResponse)

        if (event.data.success) {
          resolve({
            dashboard: event.data.dashboard,
            skipped: event.data.skipped ?? [],
            debug: event.data.debug,
            snapshotData: event.data.snapshotData,
          })
        } else {
          reject(new Error(event.data.error || 'Failed to create snapshot'))
        }
      }

      timeout = window.setTimeout(() => {
        window.removeEventListener('message', handleResponse)
        reject(new Error('Create snapshot request timeout'))
      }, 120000)

      window.addEventListener('message', handleResponse)
      dashboardIframe.value.contentWindow.postMessage(
        {
          type: 'create-snapshot-request',
          session: props.sessionId,
          requestId,
          snapshotName,
        },
        window.location.origin
      )
    })
  }

  onMounted(() => {
    window.addEventListener('message', handleMessage)
  })

  onUnmounted(() => {
    if (dashboardIframe.value) {
      dashboardIframe.value.src = 'about:blank'
    }

    window.removeEventListener('message', handleMessage)
  })

  defineExpose({
    sendDashboardData,
    requestCreateSnapshot,
  })
</script>

<style lang="less" scoped>
  .perses-dashboard-iframe {
    width: 100%;
    height: 100%;
    border: none;
  }
</style>
