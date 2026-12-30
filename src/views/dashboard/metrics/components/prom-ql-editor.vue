<template lang="pug">
.promql-editor-container
  CodeMirror.promql-codemirror(
    :placeholder="placeholder"
    :modelValue="props.modelValue"
    :extensions="extensions"
    :spellcheck="false"
    :autofocus="false"
    :indent-with-tab="false"
    :tabSize="2"
    :disabled="disabled"
    @change="codeUpdate"
    @ready="onEditorReady"
  )
  .query-button-container
    a-tooltip(position="right" :content="$t('metrics.enterHint')")
      a-button.query-run-button(
        type="primary"
        size="medium"
        :loading="queryLoading"
        @click="handleQuery"
      )
        template(#icon)
          icon-loading(v-if="queryLoading" spin)
          icon-play-arrow(v-else)
        | {{ $t('dashboard.runQuery') }}
</template>

<script setup lang="ts">
  import { ref, computed, watch, onMounted } from 'vue'
  import { Codemirror as CodeMirror } from 'vue-codemirror'
  import { basicSetup } from 'codemirror'
  import { PromQLExtension } from '@prometheus-io/codemirror-promql'
  import { useSignalDatabase } from '@/observability/signal-database'
  import axios from 'axios'
  import { keymap, EditorView, tooltips } from '@codemirror/view'
  import { Prec } from '@codemirror/state'
  import { IconLoading, IconPlayArrow } from '@arco-design/web-vue/es/icon'

  const props = defineProps<{
    modelValue: string
    disabled?: boolean
    placeholder?: string
    queryLoading?: boolean
  }>()

  const emit = defineEmits<{
    (e: 'update:modelValue', value: string): void
    (e: 'query'): void
  }>()

  const metricsDatabase = useSignalDatabase('metrics')
  let editorView: any = null

  const prometheusBaseURL = '/v1/prometheus/api/v1'
  const createResponse = (data: any, status = 200, statusText = 'OK'): Response => {
    const responseBody = JSON.stringify(data)
    const bodyStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(responseBody))
        controller.close()
      },
    })

    return {
      ok: true,
      status,
      statusText,
      headers: new Headers(),
      redirected: false,
      type: 'cors' as const,
      url: '',
      body: bodyStream,
      bodyUsed: false,
      clone: () => ({ ...data, body: bodyStream }),
      json: async () => data,
      text: async () => responseBody,
      blob: async () => new Blob([responseBody]),
      arrayBuffer: async () => new TextEncoder().encode(responseBody).buffer,
      formData: async () => new FormData(),
      bytes: async () => new TextEncoder().encode(responseBody),
    } as unknown as Response
  }

  const handleQuery = () => {
    emit('query')
  }
  const normalizeUrl = (resource: any): string => {
    const requestUrl = typeof resource === 'object' && resource.url ? resource.url : resource

    if (typeof requestUrl === 'string') {
      if (requestUrl.startsWith('http')) {
        return requestUrl
      }
      if (requestUrl.startsWith('/v1/prometheus/api/v1/')) {
        return requestUrl
      }
      if (requestUrl.startsWith('/api/v1/')) {
        return `/v1/prometheus${requestUrl}`
      }
      if (requestUrl.startsWith('/')) {
        return `${prometheusBaseURL}${requestUrl}`
      }
      return `${prometheusBaseURL}/${requestUrl}`
    }
    return requestUrl
  }

  // PromQL client passes Fetch Headers; axios must get a plain object or Firefox
  // throws "Invalid header name" on GET (headers.get is treated as method config).
  const toPlainHeaders = (headers: any): Record<string, string> => {
    if (!headers) return {}
    if (typeof Headers !== 'undefined' && headers instanceof Headers) {
      return Object.fromEntries(headers.entries())
    }
    if (typeof headers.entries === 'function') {
      try {
        return Object.fromEntries(headers.entries())
      } catch {
        // fall through
      }
    }
    return { ...headers }
  }

  const myHTTPClient = async (resource: any, options: any = {}): Promise<Response> => {
    const requestUrl = normalizeUrl(resource)

    if (requestUrl.includes('/metadata')) {
      return createResponse({ status: 'success', data: {} })
    }

    try {
      const { method = 'GET', headers = {}, params, body } = options
      const config: any = {
        method,
        headers: toPlainHeaders(headers),
        params: {
          db: metricsDatabase.value,
        },
      }

      if (params) {
        config.params = { ...config.params, ...params }
      }

      if (body) {
        config.data = body
      }

      const response = await axios({
        url: requestUrl,
        ...config,
      })

      let responseData = { status: 'success', data: response.data }

      if (
        requestUrl.includes('/label/__name__/values') ||
        requestUrl.includes('/labels') ||
        (requestUrl.includes('/label/') && requestUrl.includes('/values'))
      ) {
        responseData = { status: 'success', data: response.data }

        if (!Array.isArray(response.data)) {
          responseData.data = []
        }
      } else if (requestUrl.includes('/series')) {
        responseData = { status: 'success', data: response.data }

        if (!Array.isArray(response.data)) {
          responseData.data = []
        }
      } else {
        responseData = { status: 'success', data: response.data }

        if (!Array.isArray(response.data)) {
          responseData.data = []
        }
      }

      return createResponse(responseData, response.status, response.statusText)
    } catch (error: any) {
      console.error('PromQL fetch error:', error)
      return createResponse(
        { status: 'error', error: error.message },
        error.response?.status || 500,
        error.message || 'Network Error'
      )
    }
  }

  // Create PromQL extension
  const promqlExtension = ref<any>(null)

  const initializePromQLExtension = () => {
    promqlExtension.value = new PromQLExtension()
      .activateCompletion(true)
      .activateLinter(true)
      .setComplete({
        remote: {
          url: '',
          fetchFn: myHTTPClient,
          lookbackInterval: 60 * 60 * 1000,
        },
      })
      .asExtension()
  }

  // Match Prometheus UI: Enter runs query, Shift-Enter inserts newline, long lines wrap.
  const queryKeymap = Prec.highest(
    keymap.of([
      {
        key: 'Enter',
        run: () => {
          handleQuery()
          return true
        },
      },
      {
        key: 'Shift-Enter',
        run: (view) => {
          view.dispatch(view.state.replaceSelection('\n'))
          return true
        },
      },
      {
        key: 'Ctrl-Enter',
        run: () => {
          handleQuery()
          return true
        },
      },
      {
        key: 'Cmd-Enter',
        run: () => {
          handleQuery()
          return true
        },
      },
    ])
  )

  // Mount completion/hover tooltips on body so they are not clipped by the
  // editor's overflow:hidden or covered by the results pane stacking context.
  const tooltipExt = tooltips({ parent: document.body })

  const extensions = computed(() => {
    const exts = [basicSetup, EditorView.lineWrapping, queryKeymap, tooltipExt]

    if (promqlExtension.value) {
      exts.push(promqlExtension.value)
    }

    return exts
  })

  const codeUpdate = (content: string) => {
    emit('update:modelValue', content)
  }

  const onEditorReady = (payload: any) => {
    editorView = payload.view
  }
  const insertTextAtCursor = (text: string) => {
    if (!editorView) return

    const transaction = editorView.state.update({
      changes: {
        from: editorView.state.selection.main.head,
        insert: text,
      },
      selection: {
        anchor: editorView.state.selection.main.head + text.length,
      },
    })

    editorView.dispatch(transaction)
    editorView.focus()
  }

  const replaceEditorContent = (text: string) => {
    if (!editorView) {
      emit('update:modelValue', text)
      return
    }

    const docLength = editorView.state.doc.length
    editorView.dispatch({
      changes: { from: 0, to: docLength, insert: text },
      selection: { anchor: text.length },
    })
    editorView.focus()
    codeUpdate(text)
  }

  const focus = () => {
    if (editorView) {
      editorView.focus()
    }
  }

  const getCursorPosition = () => {
    if (!editorView) return 0
    return editorView.state.selection.main.head
  }

  const getText = () => {
    if (!editorView) return ''
    return editorView.state.doc.toString()
  }

  watch(metricsDatabase, () => {
    initializePromQLExtension()
  })

  onMounted(() => {
    initializePromQLExtension()
  })
  defineExpose({
    insertTextAtCursor,
    replaceEditorContent,
    focus,
    getCursorPosition,
    getText,
  })
</script>

<style lang="less" scoped>
  .promql-editor-container {
    display: flex;
    align-items: stretch;
    gap: 0;
    min-width: 0;
    width: 100%;
    min-height: var(--gpt-control-height-md);
  }

  .promql-codemirror {
    flex: 1;
    min-width: 0;
    width: 100%;
  }

  .query-button-container {
    display: flex;
    align-items: stretch;
    flex-shrink: 0;

    :deep(> span) {
      display: flex;
      align-items: stretch;
      height: 100%;
    }
  }

  .query-run-button {
    height: 100%;
    min-height: var(--gpt-control-height-md);
    border-radius: 0 var(--gpt-radius-sm) var(--gpt-radius-sm) 0;
  }

  :deep(.arco-card.light-editor-card) {
    padding-right: 0;
  }
  :deep(.arco-card-body) {
    height: 100%;
  }
  :deep(.cm-focused) {
    outline: none;
  }

  :deep(.cm-editor) {
    min-height: var(--gpt-control-height-md);
    height: auto;
    max-height: 160px;
    overflow: hidden;
    width: 100%;
    min-width: 0;
    background: var(--gpt-bg-panel);
    color: var(--gpt-text-primary);
    border: 1px solid var(--gpt-editor-border);
    border-radius: var(--gpt-radius-sm) 0 0 var(--gpt-radius-sm);
    transition: border-color 0.2s ease-in-out, box-shadow 0.2s ease-in-out;
  }

  :deep(.cm-editor .cm-content),
  :deep(.cm-editor .cm-line),
  :deep(.ͼ1.cm-editor .cm-content),
  :deep(.ͼ1.cm-editor .cm-line) {
    line-height: 20px;
  }

  :deep(.cm-scroller) {
    overflow-x: hidden;
    overflow-y: auto;
    font-family: var(--vp-font-family-base);
    font-size: var(--gpt-font-lg);
    font-weight: 400;
    line-height: 1.5;
  }

  :deep(.cm-content) {
    padding: 5px var(--gpt-gap-md);
    min-height: calc(var(--gpt-control-height-md) - 2px);
    box-sizing: border-box;
    font-family: inherit;
    font-size: inherit;
    font-weight: inherit;
  }

  :deep(.cm-line) {
    padding: 0;
  }

  :deep(.cm-activeLine),
  :deep(.ͼ1 .cm-activeLine) {
    background-color: transparent !important;
  }

  :deep(.cm-gutters) {
    display: none !important;
  }

  :deep(.cm-lineNumbers) {
    display: none !important;
  }
</style>

<style lang="less">
  /* Unscoped: tooltips mount on document.body, so scoped :deep will not match. */
  .cm-tooltip {
    z-index: 1100;
  }

  .cm-tooltip.cm-tooltip-autocomplete {
    background-color: var(--gpt-bg-surface);
    border: 1px solid var(--gpt-border-default);
    border-radius: var(--gpt-radius-sm);
    box-shadow: 0 2px 8px var(--box-shadow-color);

    & > ul {
      box-sizing: border-box;
      max-width: min(700px, 95vw);
      max-height: 350px;
      margin: 0;
      padding: 0;
      overflow: hidden auto;
      list-style: none;
      font-family: 'DejaVu Sans Mono', monospace;
    }

    & > ul > li {
      padding: var(--gpt-gap-sm) var(--gpt-gap-md);
      cursor: pointer;

      &:hover {
        background-color: var(--gpt-bg-header);
      }

      &[aria-selected] {
        background-color: var(--gpt-nav-active-bg);
        color: unset;
      }
    }
  }

  /* Sibling of the list, positioned by CodeMirror — don't override top/left/max-width. */
  .cm-tooltip.cm-completionInfo {
    z-index: 1101;
    box-sizing: border-box;
    padding: var(--gpt-gap-md) var(--gpt-gap-lg);
    font-family: var(--font-family-base);
    color: var(--gpt-text-primary);
    background-color: var(--gpt-bg-surface);
    border: 1px solid var(--gpt-border-default);
    border-radius: var(--gpt-radius-sm);
    box-shadow: 0 2px 8px var(--box-shadow-color);
  }

  .cm-completionInfo.cm-completionInfo-right {
    left: calc(100% + 6px);
  }

  .cm-completionInfo.cm-completionInfo-left {
    right: calc(100% + 6px);
  }

  .cm-completionIcon {
    box-sizing: content-box;
    margin-right: 10px;
    font-size: var(--gpt-font-xl);
    line-height: 1;
    vertical-align: top;
    color: var(--gpt-main-purple);
    opacity: 1;
  }

  .cm-completionMatchedText {
    color: var(--gpt-brand-700);
    font-weight: bold;
    text-decoration: none;
  }

  .cm-completionDetail {
    margin-left: 0.75em;
    color: var(--gpt-text-muted);
    font-size: var(--gpt-font-base);
    font-style: italic;
  }
</style>
