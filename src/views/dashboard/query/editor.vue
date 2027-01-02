<template lang="pug">
a-card.editor-card.editor-card--inset.gpt-query-editor-inset.gpt-workspace-pane(:bordered="false")
  .editor-toolbar
    .editor-toolbar-main
      QueryToolbarRunButton(
        ref="runQueryBtnRef"
        abort-key="run-part"
        button-type="primary"
        button-class="run-query-btn query-run-btn--primary"
        :on-run="executePartQuery"
        @preview="scheduleReveal('run')"
        @leave="cancelReveal()"
      )
        template(#icon)
          icon-play-arrow
        span {{ $t('dashboard.runQuery') + runQueryTargetLabel }}
      a-button-group.explain-toolbar-group
        QueryToolbarRunButton(
          abort-key="explain"
          button-type="outline"
          button-class="explain-query-btn query-run-btn--outline"
          :on-run="executeExplain"
          @preview="scheduleReveal('explain')"
          @leave="cancelReveal()"
        )
          template(#icon)
            svg.icon-16
              use(href="#explain")
          span {{ $t('dashboard.explainQuery') + `${currentQueryNumber ? ' #' + currentQueryNumber : ''} ` }}
        a-dropdown(position="bl")
          a-button(type="outline")
            template(#icon)
              icon-down
          template(#content)
            a-doption(@click="showImportExplainModal")
              template(#icon)
                icon-import
              | {{ $t('dashboard.importExplain') }}
      a-tooltip(
        v-if="queryType === 'sql'"
        position="br"
        content="Alt + Enter"
        mini
      )
        QueryToolbarRunButton(
          ref="runAllBtnRef"
          abort-key="run-all"
          button-type="outline"
          button-class="run-all-btn query-run-btn--outline"
          :on-run="executeRunAll"
        )
          template(#icon)
            icon-play-arrow-fill.run-all-play-icon
          | {{ $t('dashboard.runAll') }}
      a-form.prom-form(layout="inline" v-show="queryType === 'promql'" :model="promForm")
        a-space(:size="10")
          a-form-item(:hide-label="true")
            TimeSelect(
              v-model:time-length="promForm.time"
              v-model:time-range="promForm.range"
              flex-direction="row-reverse"
              button-size="medium"
              :relative-time-map="queryTimeMap"
              :relative-time-options="queryTimeOptions"
            )
          a-form-item(:hide-label="true")
            a-input(
              v-model="promForm.step"
              size="medium"
              hide-button
              :placeholder="`Auto (${autoPromStep(promForm)}s)`"
              :style="{ width: '180px' }"
            )
              template(#prefix) Step
              template(#suffix)
                a-popover(trigger="hover")
                  svg.icon
                    use(href="#question")
                  template(#content)
                    a-list(size="small" :split="false" :bordered="false")
                      template(#header)
                        | {{ $t('dashboard.supportedDurations') }}
                      a-list-item(v-for="item of durationsList" :key="item")
                        a-typography-text(code) {{ item.key }}
                        span.ml-4 {{ item.value }}
                      a-list-item
                        span.ml-2 {{ $t('dashboard.examples') }}
                        a-typography-text(v-for="item of durationExamples" :key="item" code) {{ item }}
    .query-select
      a-tooltip(
        v-if="queryType === 'sql'"
        mini
        position="left"
        :content="$t('dashboard.timeAssistance')"
      )
        a-button(type="outline" @click="openTimeAssistance")
          template(#icon)
            svg.icon-16
              use(href="#time")
      TimeAssistance(v-if="queryType === 'sql'" ref="tsRef" :cm="currentView")
      a-tooltip(mini :content="$t('dashboard.format')")
        a-button(type="outline" :disabled="isButtonDisabled" @click="formatSql()")
          template(#icon)
            svg.icon-16
              use(href="#code")
      a-tooltip(mini :content="$t('dashboard.clearCode')")
        a-button(type="outline" :disabled="isButtonDisabled" @click="clearCode")
          template(#icon)
            svg.icon-16
              use(href="#clear")
      a-select.query-type-select(v-model="queryType" :trigger-props="{ 'content-class': 'query-select' }")
        a-option(v-for="query of queryOptions" :="query")

a-resize-box.panel-resize(v-model:height="editorHeight" :directions="['bottom']" :style="editorResizeStyle")
  .editor-resize-content
    a-tabs.query-tabs(:default-active-key="'sql'" :active-key="queryType")
      a-tab-pane(key="sql")
        .full-width-height-editor.gpt-light-editor.query-editor-surface
          CodeMirror(
            v-model="codes.sql"
            :style="{ width: '100%', height: '100%' }"
            :spellcheck="spellcheck"
            :autofocus="autofocus"
            :indent-with-tab="indentWithTab"
            :tabSize="tabSize"
            :extensions="extensionsForSql"
            @ready="handleReadySql"
            @update="codeUpdate('sql')"
          )
      a-tab-pane(key="promql")
        .full-width-height-editor.gpt-light-editor.query-editor-surface
          CodeMirror(
            v-model="codes.promql"
            :style="{ width: '100%', height: '100%' }"
            :spellcheck="spellcheck"
            :autofocus="autofocus"
            :indent-with-tab="indentWithTab"
            :tabSize="tabSize"
            :extensions="extensionsForPromql"
            @ready="handleReadyPromql"
            @update="codeUpdate('promql')"
          )
a-modal(
  v-model:visible="importExplainModalVisible"
  modal-class="import-explain-modal gpt-form-modal"
  :title="$t('explain.importModalTitle')"
  :width="800"
  @ok="handleImportExplain"
)
  a-form(layout="vertical" :model="importExplainForm" :auto-label-width="true")
    a-form-item(field="explainJson" hide-label validate-trigger="blur")
      a-textarea(
        v-model="importExplainForm.explainJson"
        :placeholder="placeholder"
        :auto-size="{ minRows: 10, maxRows: 20 }"
        @paste="onPaste"
      )
</template>

<script lang="ts" setup name="Editor">
  import { autoPromStep, resolvePromForm } from '@/utils/promql-range'
  import { Codemirror as CodeMirror } from 'vue-codemirror'
  import { EditorView, keymap } from '@codemirror/view'
  import { acceptCompletion } from '@codemirror/autocomplete'
  import type { PromForm, ResultType } from '@/store/modules/code-run/types'
  import { useStorage, useTimeoutFn } from '@vueuse/core'
  import { useI18n } from 'vue-i18n'
  import {
    sqlFormatter,
    parseSqlStatements,
    findStatementAtPosition,
    findStatementsInSelection,
    promqlFormatter,
  } from '@/utils/sql'
  import { Message } from '@arco-design/web-vue'
  import QueryToolbarRunButton from '@/components/query-toolbar-run-button/index.vue'
  import { getExplainResultKeyCount } from '@/services/code-run'
  import useUiPref from '@/composables/use-ui-pref'
  import createLazySqlCompletionExtension from '@/utils/sql-lazy-completion'
  import { useQuerySession } from './use-query-session'
  import { runLiveExplain } from './run-live-explain'
  import {
    createStatementDecorationExtension,
    isSourceRangeFresh,
    setStatementDecorations,
    type StatementStatusMark,
  } from './statement-decorations'
  import { durationExamples, timeOptionsArray, getQueryTimeMap, getDurations } from '../config'

  const { t } = useI18n()

  // Locale-aware replacements for the static config tables
  const queryTimeMap = computed(() => getQueryTimeMap(t))
  const durationsList = computed(() => getDurations(t))

  export interface Props {
    spellcheck?: boolean
    autofocus?: boolean
    indentWithTab?: boolean
    tabSize?: number
    focusMode?: boolean
  }
  const props = withDefaults(defineProps<Props>(), {
    spellcheck: true,
    autofocus: true,
    indentWithTab: true,
    tabSize: 2,
    focusMode: false,
  })

  const editorHeight = useUiPref('queryEditorHeight', 266)

  const editorResizeStyle = {
    'min-height': '120px',
    'max-height': '60vh',
  }

  const tsRef = ref<InstanceType<typeof import('./time-assistance.vue').default> | null>(null)

  const session = useQuerySession()
  const { codes, queryType, cursorAt, queryOptions, sqlView, promqlView, clearCode, runQuery } = useQueryCode(
    session.database
  )

  // Get current active CodeMirror view based on query type
  const currentView = computed(() => {
    return queryType.value === 'sql' ? sqlView.value : promqlView.value
  })

  const promForm = reactive<PromForm>({
    time: 5,
    step: '',
    range: [],
  })
  const { extensions } = storeToRefs(useDataBaseStore())
  const explainResultKeyCount = getExplainResultKeyCount()
  const importExplainForm = reactive({
    explainJson: '',
  })
  const currentQueryNumber = ref<number>(0)
  const currentStatement = ref<string>('')
  /** Selected statements for the primary Run button label, e.g. #2-#3. */
  const selectedQueryNumbers = ref<number[]>([])
  const runQueryTargetLabel = computed(() => {
    if (queryType.value !== 'sql') return ''
    const numbers = selectedQueryNumbers.value
    if (numbers.length > 1) {
      const first = numbers[0]
      const last = numbers[numbers.length - 1]
      return first === last ? ` #${first}` : ` #${first}-${last}`
    }
    if (numbers.length === 1) return ` #${numbers[0]}`
    return currentQueryNumber.value ? ` #${currentQueryNumber.value}` : ''
  })
  const importExplainModalVisible = ref(false)
  const runQueryBtnRef = ref<InstanceType<typeof QueryToolbarRunButton> | null>(null)
  const runAllBtnRef = ref<InstanceType<typeof QueryToolbarRunButton> | null>(null)

  const openTimeAssistance = () => {
    if (queryType.value !== 'sql' || !tsRef.value) {
      return
    }
    tsRef.value.open()
  }
  // Show the import explain modal
  const showImportExplainModal = () => {
    importExplainModalVisible.value = true
  }

  // Handle importing explain data
  const handleImportExplain = async () => {
    try {
      // Parse the input JSON
      const jsonData = JSON.parse(importExplainForm.explainJson)
      // Check if it has the expected structure
      if (!jsonData.output || !jsonData.output[0]?.records) {
        throw new Error('Invalid explain result format. Expected "output" array with records.')
      }

      // Create a result object similar to what runCode would create
      const newResult = {
        records: jsonData.output[0].records,
        dimensionsAndXName: { dimensions: [], xAxis: '' },
        key: `explain - ${(explainResultKeyCount.value += 1)}`,
        type: queryType.value || 'sql',
        name: 'explain',
        executionTime: jsonData.execution_time_ms,
      }

      session.appendExplainResult(newResult as any)

      // Clear the form and close the modal
      importExplainForm.explainJson = ''
      importExplainModalVisible.value = false

      Message.success(t('explain.imported'))
    } catch (error) {
      Message.error(t('explain.parseFailed', { msg: error instanceof Error ? error.message : String(error) }))
    }
  }

  const isButtonDisabled = computed(() => {
    if (codes.value[queryType.value].trim().length === 0) {
      return true
    }
    if (queryType.value === 'promql') {
      const hasRange = promForm.range ? promForm.range.length > 0 : false
      if (!promForm.time && !hasRange) {
        return true
      }
    }
    return false
  })

  const remeasureEditors = () => {
    nextTick(() => {
      requestAnimationFrame(() => {
        sqlView.value?.requestMeasure?.()
        promqlView.value?.requestMeasure?.()
      })
    })
  }

  watch(() => props.focusMode, remeasureEditors)

  const getRunTargets = (
    statements: ReturnType<typeof parseSqlStatements>,
    selection: { from: number; to: number }
  ) => {
    if (selection.from !== selection.to) return findStatementsInSelection(statements, selection.from, selection.to)
    const hit = findStatementAtPosition(statements, selection.from)
    return hit ? [hit] : []
  }

  // Ignore quick pointer passes and leave partially visible statements in place.
  const { start: scheduleReveal, stop: cancelReveal } = useTimeoutFn(
    (action: 'run' | 'explain') => {
      const view = sqlView.value
      if (!view || queryType.value !== 'sql') return
      const matches = getRunTargets(parseSqlStatements(view.state.doc.toString()), view.state.selection.main)
      // Explain only uses the first statement in a selection.
      const targets = action === 'explain' ? matches.slice(0, 1) : matches
      if (!targets.length) return

      const { top, bottom } = view.scrollDOM.getBoundingClientRect()
      const origin = view.documentTop
      const visible = targets.some(
        ({ statement }) =>
          origin + view.lineBlockAt(statement.start).top < bottom &&
          origin + view.lineBlockAt(statement.end).bottom > top
      )
      if (!visible) {
        view.dispatch({ effects: EditorView.scrollIntoView(targets[0].statement.start, { y: 'center' }) })
      }
    },
    250,
    { immediate: false }
  )

  const updateCurrentStatement = (sql: string, selection: { from: number; to: number }) => {
    if (!sql) {
      currentQueryNumber.value = 0
      currentStatement.value = ''
      selectedQueryNumbers.value = []
      session.activeStatementIndex.value = null
      return
    }

    if (queryType.value === 'promql') {
      currentQueryNumber.value = 0
      currentStatement.value = sql
      selectedQueryNumbers.value = []
      session.activeStatementIndex.value = 0
      session.logFocus.value = 'cursor'
      return
    }

    const statements = parseSqlStatements(sql)
    const targets = getRunTargets(statements, selection)
    selectedQueryNumbers.value = targets.map(({ index }) => index + 1)
    const [result] = targets

    if (result) {
      const { statement, index } = result
      currentQueryNumber.value = index + 1
      currentStatement.value = statement.text
      // Switching statements reclaims strip from result-tab focus.
      if (session.activeStatementIndex.value !== index) {
        session.logFocus.value = 'cursor'
      }
      session.activeStatementIndex.value = index
    } else {
      currentQueryNumber.value = 0
      currentStatement.value = ''
      selectedQueryNumbers.value = []
      session.activeStatementIndex.value = null
    }
  }

  const normalizeSqlText = (sql: string) => sql.replace(/\s+/g, ' ').trim()

  const resolveResultSourceRange = (doc: string, result: ResultType) => {
    if (result.sourceRange && result.query && isSourceRangeFresh(doc, result.sourceRange, result.query)) {
      return result.sourceRange
    }

    // Fallback when stored offsets were taken from a trimmed buffer or the doc shifted slightly.
    if (typeof result.statementIndex === 'number') {
      const statements = parseSqlStatements(doc)
      const stmt = statements[result.statementIndex]
      if (!stmt) return null
      if (result.query && normalizeSqlText(stmt.text) !== normalizeSqlText(result.query)) return null
      return { start: stmt.start, end: stmt.end }
    }

    return null
  }

  /** Avoid dispatch→onUpdate→sync loops when range + statuses are unchanged. */
  let lastDecoratedRange: { start: number; end: number } | null = null
  let lastStatusesKey = ''
  let hasDecoratedRange = false

  const sameStatementRange = (a: { start: number; end: number } | null, b: { start: number; end: number } | null) =>
    (a == null && b == null) || (!!a && !!b && a.start === b.start && a.end === b.end)

  const statusesKey = (statuses: StatementStatusMark[]) =>
    statuses.map((item) => `${item.statementIndex}:${item.status}:${item.range.start}-${item.range.end}`).join('|')

  const collectStatementStatuses = (doc: string): StatementStatusMark[] => {
    const byIndex = new Map<number, StatementStatusMark>()
    session.queryLogs.value.forEach((log) => {
      if (!log.statements?.length) return
      const status: StatementStatusMark['status'] = log.error ? 'error' : 'success'
      log.statements.forEach((stmt) => {
        if (!stmt.sourceRange) return
        if (!isSourceRangeFresh(doc, stmt.sourceRange, stmt.queryText)) return
        byIndex.set(stmt.statementIndex, {
          statementIndex: stmt.statementIndex,
          range: stmt.sourceRange,
          status: stmt.status === 'error' || log.error ? 'error' : status,
        })
      })
    })
    return [...byIndex.values()]
  }

  const syncStatementDecorations = () => {
    const view = sqlView.value
    if (!view || queryType.value !== 'sql') return

    const doc = view.state.doc.toString()
    const cursor = view.state.selection.main.from
    const statements = parseSqlStatements(doc)
    const atCursor = findStatementAtPosition(statements, cursor)
    const currentRange = atCursor ? { start: atCursor.statement.start, end: atCursor.statement.end } : null
    const statuses = collectStatementStatuses(doc)
    const nextStatusesKey = statusesKey(statuses)

    if (
      hasDecoratedRange &&
      sameStatementRange(currentRange, lastDecoratedRange) &&
      nextStatusesKey === lastStatusesKey
    ) {
      return
    }

    hasDecoratedRange = true
    lastDecoratedRange = currentRange
    lastStatusesKey = nextStatusesKey
    view.dispatch({
      effects: setStatementDecorations.of({ currentRange, statuses }),
    })
  }

  /** User-initiated: scroll/select the statement that produced a result (does not run on tab switch). */
  const revealResultInEditor = (result: ResultType) => {
    const view = sqlView.value
    if (!view || result.type !== 'sql') return false

    const doc = view.state.doc.toString()
    const range = resolveResultSourceRange(doc, result)
    if (!range) {
      Message.warning(t('dashboard.showInEditorUnavailable'))
      return false
    }

    // Place caret only — do not select the whole statement. Full selection paints a
    // second wash and, with duplicate SQL lines, lights up every identical copy.
    const from = Math.max(0, Math.min(range.start, doc.length))
    view.focus()
    view.dispatch({
      selection: { anchor: from },
      effects: EditorView.scrollIntoView(from, { y: 'center' }),
    })
    nextTick(() => syncStatementDecorations())
    return true
  }

  session.registerRevealInEditor(revealResultInEditor)

  const findStatementLogRef = (mark: StatementStatusMark) => {
    for (let index = session.queryLogs.value.length - 1; index >= 0; index -= 1) {
      const statement = session.queryLogs.value[index].statements?.find(
        (item) =>
          item.statementIndex === mark.statementIndex &&
          item.sourceRange?.start === mark.range.start &&
          item.sourceRange?.end === mark.range.end
      )
      if (statement) return statement
    }
    return undefined
  }

  /** Clicking a gutter status focuses its statement and opens its result or error context. */
  const handleStatementStatusClick = (event: MouseEvent, view: EditorView) => {
    const { target } = event
    if (!(target instanceof Element)) return false
    const marker = target.closest<HTMLElement>('.cm-stmt-gutter-mark')
    if (!marker || !view.dom.contains(marker)) return false

    const statementIndex = Number(marker.dataset.statementIndex)
    const start = Number(marker.dataset.rangeStart)
    const end = Number(marker.dataset.rangeEnd)
    if (!Number.isFinite(statementIndex) || !Number.isFinite(start) || !Number.isFinite(end)) return false

    event.preventDefault()
    event.stopPropagation()
    const mark: StatementStatusMark = {
      statementIndex,
      range: { start, end },
      status: marker.dataset.status === 'error' ? 'error' : 'success',
    }
    const from = Math.max(0, Math.min(start, view.state.doc.length))
    view.focus()
    view.dispatch({
      selection: { anchor: from },
      effects: EditorView.scrollIntoView(from, { y: 'center' }),
    })

    const statement = findStatementLogRef(mark)
    if (statement?.resultKey != null && session.selectResult(statement.resultKey)) {
      nextTick(() => syncStatementDecorations())
      return true
    }
    session.logFocus.value = 'cursor'
    nextTick(() => syncStatementDecorations())
    return true
  }

  const codeUpdate = (type: string) => {
    const view = type === 'sql' ? sqlView.value : promqlView.value
    if (view && type === queryType.value) {
      const selection = view.state.selection.main
      cursorAt.value = [selection.from, selection.to]

      updateCurrentStatement(view.state.doc.toString(), selection)
      if (type === 'sql') syncStatementDecorations()
    }
  }

  const boundGutterClickViews = new WeakSet<EditorView>()
  const handleReadySql = (payload: any) => {
    const view = payload.view as EditorView
    sqlView.value = view
    if (!boundGutterClickViews.has(view)) {
      boundGutterClickViews.add(view)
      // domEventHandlers only listens on contentDOM; gutter clicks bubble to view.dom.
      view.dom.addEventListener('click', (event) => {
        handleStatementStatusClick(event, view)
      })
    }
    codeUpdate('sql')
  }
  const handleReadyPromql = (payload: any) => {
    promqlView.value = payload.view
    codeUpdate('promql')
  }

  const executeRunAll = async () => {
    // Provenance offsets must come from the live editor document, not a trimmed copy.
    const doc =
      queryType.value === 'sql' ? sqlView.value?.state.doc.toString() ?? codes.value.sql : codes.value[queryType.value]
    const code = doc.trim()
    const provenance = queryType.value === 'sql' ? { sourceStatements: parseSqlStatements(doc) } : undefined
    const res = await runQuery(code, queryType.value, false, promForm, 'run-all', provenance)
    if ((res as { cancelled?: boolean })?.cancelled) return
    if (res?.results?.length) session.appendResults(res.results)
    if (res?.log) session.appendLog(res.log)
    nextTick(() => syncStatementDecorations())
  }

  const resolveStatementToRun = (): {
    code: string
    provenance?: {
      sourceStatements: ReturnType<typeof parseSqlStatements>
      executedStatementIndexes: number[]
    }
  } => {
    if (queryType.value === 'promql') {
      const code = currentStatement.value || codes.value.promql
      return {
        code,
        provenance: {
          sourceStatements: [{ text: code, start: 0, end: Math.max(0, code.length - 1) }],
          executedStatementIndexes: [0],
        },
      }
    }
    const view = sqlView.value
    if (view) {
      const doc = view.state.doc.toString()
      const statements = parseSqlStatements(doc)
      const targets = getRunTargets(statements, view.state.selection.main)
      if (!targets.length) return { code: '' }
      return {
        code: targets.map(({ statement }) => statement.text).join('\n'),
        provenance: {
          sourceStatements: statements,
          executedStatementIndexes: targets.map(({ index }) => index),
        },
      }
    }
    const code = currentStatement.value
    return { code }
  }

  const executePartQuery = async () => {
    cancelReveal()
    const { code, provenance } = resolveStatementToRun()
    if (!code.trim()) return
    const res = await runQuery(code, queryType.value, false, promForm, 'run-part', provenance)
    if ((res as { cancelled?: boolean })?.cancelled) return
    if (res?.results?.length) session.appendResults(res.results)
    if (res?.log) session.appendLog(res.log)
    nextTick(() => syncStatementDecorations())
  }

  /** Format selection if any; otherwise only the statement under the cursor. */
  const formatSql = async () => {
    if (queryType.value === 'promql') {
      if (!codes.value.promql.trim()) return
      try {
        codes.value.promql = await promqlFormatter(codes.value.promql)
      } catch {
        //
      }
      return
    }

    if (queryType.value !== 'sql') return

    const view = sqlView.value
    const doc = view?.state.doc.toString() ?? codes.value.sql
    if (!doc.trim()) return

    if (!view) {
      codes.value.sql = sqlFormatter(doc)
      return
    }

    const sel = view.state.selection.main
    let from: number
    let to: number
    let raw: string

    if (sel.from !== sel.to) {
      ;({ from, to } = sel)
      raw = doc.slice(from, to)
    } else {
      const statements = parseSqlStatements(doc)
      const hit = findStatementAtPosition(statements, sel.head)
      if (!hit) return
      from = hit.statement.start
      to = hit.statement.end + 1
      raw = hit.statement.text
    }

    if (!raw.trim()) return
    const formatted = sqlFormatter(raw)
    view.dispatch({
      changes: { from, to, insert: formatted },
      selection: { anchor: from, head: from + formatted.length },
      scrollIntoView: true,
    })
    nextTick(() => syncStatementDecorations())
  }

  const isTqlEvalStatement = (sql: string) => {
    const trimmed = sql.trim().toLowerCase()
    return trimmed.startsWith('tql eval') || trimmed.startsWith('tql evaluate')
  }

  /** `/v1/sql/analyze/stream` accepts only a single `... ANALYZE VERBOSE` statement. */
  const buildExplainCommand = (queryString: string): string | null => {
    if (queryType.value === 'promql') {
      const {
        range: [start, end],
        step,
      } = resolvePromForm(promForm)
      const rangePrefix = `(${start}, ${end}, '${step}')`
      return `TQL ANALYZE VERBOSE FORMAT JSON ${rangePrefix} ${queryString}`
    }

    if (isTqlEvalStatement(queryString)) {
      const matches = queryString.match(/^tql\s+eval(?:uate)?\s+([\s\S]*)$/i)
      const rest = matches?.[1]?.trim()
      if (!rest) return null
      return `TQL ANALYZE VERBOSE FORMAT JSON ${rest}`
    }

    return `EXPLAIN ANALYZE VERBOSE FORMAT JSON ${queryString}`
  }

  const executeExplain = async () => {
    cancelReveal()
    const queryString = (currentStatement.value || codes.value[queryType.value] || '').trim()
    if (!queryString) return

    // The stream endpoint rejects multi-statement requests.
    if (queryType.value === 'sql' && parseSqlStatements(queryString).length > 1) {
      Message.warning(t('dashboard.explainSingleStatement'))
      return
    }

    const explainCommand = buildExplainCommand(queryString)
    if (!explainCommand) return

    // SQL, tql eval and PromQL all use SSE analyze/stream for progressive metrics.
    await runLiveExplain(explainCommand, session)
  }

  window.addEventListener('beforeunload', () => {
    localStorage.setItem(
      'queryCode',
      JSON.stringify({
        sql: codes.value.sql,
        promql: codes.value.promql,
        type: queryType.value,
      })
    )
  })

  onMounted(() => {
    const stored = useStorage('queryCode', { sql: '', promql: '', type: 'sql' }).value
    // `?sql=` is written into `codes` by the query page before this mount. Restoring the last
    // session on top of it would replace the linked SQL, so only restore an empty editor.
    // In-app navigations happen after mount and still append to whatever is already there.
    if (!codes.value.sql) {
      codes.value.sql = stored.sql || ''
      queryType.value = stored.type || 'sql'
    }
    codes.value.promql = stored.promql || ''
  })

  // Watch queryType changes and save to localStorage immediately
  watch(queryType, () => {
    localStorage.setItem(
      'queryCode',
      JSON.stringify({
        sql: codes.value.sql,
        promql: codes.value.promql,
        type: queryType.value,
      })
    )
  })

  const queryTimeOptions = computed(() =>
    timeOptionsArray.map((value) => ({
      value,
      label: getQueryTimeMap(t)[value],
    }))
  )

  const myKeymap = keymap.of([
    {
      key: `Ctrl-Enter`,
      run: () => {
        runQueryBtnRef.value?.run()
        return true
      },
    },
    {
      key: 'Alt-Enter', // Run All
      run: () => {
        runAllBtnRef.value?.run()
        return true
      },
    },
    {
      key: 'Ctrl-Shift-;', // Time Assistant（Cmd/Ctrl+Shift+;）
      run: () => {
        openTimeAssistance()
        return true
      },
    },
    {
      key: 'Tab',
      run: acceptCompletion,
    },
  ])

  const extensionsForSql = [
    myKeymap,
    createStatementDecorationExtension(),
    ...extensions.value.sql,
    createLazySqlCompletionExtension(session.database),
  ]
  const extensionsForPromql = [myKeymap, ...extensions.value.promql]

  watch(
    () => session.queryLogs.value.length,
    () => {
      nextTick(() => syncStatementDecorations())
    }
  )
  const placeholder = `Paste response from explain analyze format json here. Example format:
  {
    "output": [
      {
        "records": {
          "schema": {
            "column_schemas": []
          },
          "rows": [],
          "total_rows": 0
        }
      }
    ],
    "execution_time_ms": 0
  }`

  const onPaste = (event: ClipboardEvent) => {
    const { clipboardData } = event
    if (clipboardData) {
      const pastedText = clipboardData.getData('text/plain')
      importExplainForm.explainJson = pastedText
      try {
        const jsonData = JSON.parse(pastedText)
        if (jsonData.output && jsonData.output[0] && jsonData.output[0].records) {
          handleImportExplain()
        } else {
          Message.error(t('explain.invalidJson'))
        }
      } catch (error) {
        Message.error(t('explain.parseJsonFailed', { msg: error instanceof Error ? error.message : String(error) }))
      }
    }
  }
</script>

<style lang="less" scoped>
  .editor-card--inset.gpt-query-editor-inset {
    padding: 0 var(--gpt-page-padding-x);
  }

  .editor-toolbar {
    container-type: inline-size;
    overflow-x: auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 8px 0;
  }

  .editor-toolbar-main {
    display: flex;
    align-items: center;
    flex: 1;
    gap: 8px;
    min-width: min-content;
    flex-wrap: nowrap;
  }

  .editor-toolbar-main :deep(.prom-form .arco-form-item) {
    margin-bottom: 0;
  }

  .editor-toolbar-main :deep(.prom-form .arco-space) {
    flex-wrap: nowrap;
  }

  .query-select {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    margin-left: auto;
  }

  .query-type-select {
    width: 108px;
    flex-shrink: 0;
  }

  .query-type-select :deep(.arco-select-view-single) {
    width: 100%;
  }

  @container (max-width: 755px) {
    .editor-toolbar-main,
    .query-select {
      gap: 4px;
    }
    .editor-toolbar .editor-toolbar-main :deep(.arco-btn:not(.arco-btn-only-icon)) {
      padding-left: 4px;
      padding-right: 4px;
    }
    .editor-toolbar .query-select :deep(.query-type-select) {
      width: 64px;
      min-width: 0;
      padding-inline: 6px;
    }
  }

  .editor-resize-content {
    box-sizing: border-box;
    height: 100%;
    padding: 0 var(--gpt-page-padding-x) var(--gpt-section-padding-y);
  }

  .explain-toolbar-group {
    display: inline-flex;
    align-items: center;
  }

  .explain-toolbar-group :deep(.arco-btn:last-child) {
    width: auto;
    padding-left: 8px;
    padding-right: 8px;
  }

  :deep(.run-all-btn) .run-all-play-icon {
    color: var(--gpt-main-dark);
    font-size: var(--gpt-font-xl);
  }
</style>

<style lang="less">
  .query-tabs {
    height: 100%;

    > .arco-tabs-nav {
      height: 0;
    }

    > .arco-tabs-content {
      padding-top: 0;
      height: 100%;

      > .arco-tabs-content-list {
        height: 100%;

        .arco-tabs-pane {
          height: 100%;
        }
      }
    }
  }

  .import-explain-modal {
    .arco-textarea {
      font-family: var(--font-mono);
      min-height: 400px;
    }
  }

  // Global .gpt-light-editor .cm-activeLine uses a stronger selector than the
  // statement baseTheme rule. Keep the active line inside a statement on the
  // same background as the rest of that statement range.
  .query-editor-surface .cm-activeLine.cm-stmt-current-line,
  .query-editor-surface .ͼ1 .cm-activeLine.cm-stmt-current-line {
    background-color: rgba(139, 123, 168, 0.12) !important;
  }

  .editor-block:has(.run-query-btn:hover, .explain-query-btn:hover) .query-editor-surface .cm-stmt-current-line {
    background-color: rgba(139, 123, 168, 0.18) !important;
  }
</style>
