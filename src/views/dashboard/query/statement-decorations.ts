import { StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, gutter, type DecorationSet } from '@codemirror/view'

export type StatementRunStatus = 'success' | 'error'

export interface StatementRange {
  start: number
  end: number
}

export interface StatementStatusMark {
  statementIndex: number
  range: StatementRange
  status: StatementRunStatus
}

export interface StatementDecorationState {
  currentRange: StatementRange | null
  /** Selected result tab's source range (visual only; does not move the cursor). */
  linkedRange: StatementRange | null
  statuses: StatementStatusMark[]
}

export const setStatementDecorations = StateEffect.define<StatementDecorationState>()

const emptyState: StatementDecorationState = { currentRange: null, linkedRange: null, statuses: [] }

const currentLineDeco = Decoration.line({ class: 'cm-stmt-current-line' })
const linkedLineDeco = Decoration.line({ class: 'cm-stmt-linked-line' })

/** Inclusive editor offsets → exclusive CodeMirror range, clamped to doc. */
const toExclusive = (range: StatementRange, docLength: number) => {
  const from = Math.max(0, Math.min(range.start, docLength))
  const to = Math.max(from, Math.min(range.end + 1, docLength))
  return from < to ? { from, to } : null
}

/** First non-whitespace position in [from, to), so gutter dots sit on the SQL line, not a blank lead-in. */
const contentStart = (doc: Text, from: number, to: number) => {
  let pos = from
  while (pos < to) {
    const ch = doc.sliceString(pos, pos + 1)
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') break
    pos += 1
  }
  return Math.min(pos, Math.max(from, to - 1))
}

const buildLineDecorationsForRange = (
  range: StatementRange | null,
  doc: Text,
  deco: ReturnType<typeof Decoration.line>
): ReturnType<typeof deco.range>[] => {
  if (!range || doc.length === 0) return []
  const span = toExclusive(range, doc.length)
  if (!span) return []

  const startLine = doc.lineAt(span.from)
  const endLine = doc.lineAt(Math.max(span.from, span.to - 1))
  const lineCount = endLine.number - startLine.number + 1
  return Array.from({ length: lineCount }, (_, offset) => {
    const line = doc.line(startLine.number + offset)
    return deco.range(line.from)
  })
}

const buildLineDecorations = (state: StatementDecorationState, doc: Text): DecorationSet => {
  // Always paint linked (selected result) even when it equals the cursor statement,
  // otherwise selecting "Result N" for the current statement looks like nothing happened.
  const ranges = [
    ...buildLineDecorationsForRange(state.currentRange, doc, currentLineDeco),
    ...buildLineDecorationsForRange(state.linkedRange, doc, linkedLineDeco),
  ]
  return Decoration.set(ranges, true)
}

class StatusGutterMarker extends GutterMarker {
  constructor(readonly status: StatementRunStatus) {
    super()
  }

  eq(other: StatusGutterMarker) {
    return other.status === this.status
  }

  toDOM() {
    const el = document.createElement('div')
    el.className = `cm-stmt-gutter-mark cm-stmt-gutter-mark--${this.status}`
    el.title = this.status === 'error' ? 'error' : 'success'
    return el
  }
}

/** Map line.from → status for the statement that starts on that line. */
const buildStatusByLineFrom = (statuses: StatementStatusMark[], doc: Text) => {
  const map = new Map<number, StatementRunStatus>()
  statuses.forEach((item) => {
    const span = toExclusive(item.range, doc.length)
    if (!span) return
    const line = doc.lineAt(contentStart(doc, span.from, span.to))
    map.set(line.from, item.status)
  })
  return map
}

type StatementFields = {
  state: StatementDecorationState
  lineDeco: DecorationSet
  statusByLineFrom: Map<number, StatementRunStatus>
}

const statementFields = StateField.define<StatementFields>({
  create: () => ({
    state: emptyState,
    lineDeco: Decoration.none,
    statusByLineFrom: new Map(),
  }),
  update(value, tr) {
    const effect = tr.effects.find((item) => item.is(setStatementDecorations))
    const nextState = effect?.is(setStatementDecorations) ? effect.value : value.state
    if (!effect?.is(setStatementDecorations) && !tr.docChanged) {
      return value
    }
    return {
      state: nextState,
      lineDeco: buildLineDecorations(nextState, tr.state.doc),
      statusByLineFrom: buildStatusByLineFrom(nextState.statuses, tr.state.doc),
    }
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.lineDeco),
    gutter({
      class: 'cm-stmt-status-gutter',
      lineMarker: (view, line) => {
        const status = view.state.field(field).statusByLineFrom.get(line.from)
        return status ? new StatusGutterMarker(status) : null
      },
      lineMarkerChange: (update) =>
        update.docChanged ||
        update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setStatementDecorations))),
    }),
  ],
})

const statementDecorationTheme = EditorView.baseTheme({
  '.cm-stmt-current-line': {
    backgroundColor: 'rgba(139, 123, 168, 0.12)',
  },
  '.cm-stmt-linked-line': {
    boxShadow: 'inset 3px 0 0 var(--gpt-main-purple, #9a6bff)',
  },
  // Keep the result-link marker visible on top of the current-statement wash.
  '.cm-stmt-current-line.cm-stmt-linked-line, .cm-stmt-linked-line.cm-stmt-current-line': {
    boxShadow: 'inset 3px 0 0 var(--gpt-main-purple, #9a6bff)',
  },
  '.cm-stmt-status-gutter': {
    width: '12px',
    minWidth: '12px',
  },
  '.cm-stmt-status-gutter .cm-gutterElement': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    lineHeight: 'var(--gpt-editor-line-height, 22px)',
  },
  '.cm-stmt-gutter-mark': {
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    flexShrink: '0',
  },
  '.cm-stmt-gutter-mark--success': {
    backgroundColor: 'var(--success-color, #00b42a)',
  },
  '.cm-stmt-gutter-mark--error': {
    backgroundColor: 'var(--danger-color, #f53f3f)',
  },
})

export const createStatementDecorationExtension = (): Extension => [statementFields, statementDecorationTheme]

/** Keep a status mark only when the editor text at sourceRange still matches the snapshot. */
export const isSourceRangeFresh = (doc: string, range: StatementRange, queryText: string): boolean => {
  if (!queryText || range.start < 0 || range.end < range.start || range.start >= doc.length) {
    return false
  }
  const slice = doc.slice(range.start, Math.min(range.end + 1, doc.length)).trim()
  return slice === queryText.trim()
}
