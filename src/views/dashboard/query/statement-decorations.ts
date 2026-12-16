import { Prec, StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, gutter, type DecorationSet } from '@codemirror/view'
import i18n from '@/locale'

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
  statuses: StatementStatusMark[]
}

export const setStatementDecorations = StateEffect.define<StatementDecorationState>()

const emptyState: StatementDecorationState = { currentRange: null, statuses: [] }

const currentLineDeco = Decoration.line({ class: 'cm-stmt-current-line' })

/** Inclusive editor offsets → exclusive CodeMirror range, clamped to doc. */
const toExclusive = (range: StatementRange, docLength: number) => {
  const from = Math.max(0, Math.min(range.start, docLength))
  const to = Math.max(from, Math.min(range.end + 1, docLength))
  return from < to ? { from, to } : null
}

/** First non-whitespace position in [from, to), so gutter icons sit on the SQL line, not a blank lead-in. */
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
  return Decoration.set(buildLineDecorationsForRange(state.currentRange, doc, currentLineDeco), true)
}

class StatusGutterMarker extends GutterMarker {
  constructor(readonly mark: StatementStatusMark) {
    super()
  }

  eq(other: StatusGutterMarker) {
    return (
      other.mark.status === this.mark.status &&
      other.mark.statementIndex === this.mark.statementIndex &&
      other.mark.range.start === this.mark.range.start &&
      other.mark.range.end === this.mark.range.end
    )
  }

  toDOM() {
    const { mark } = this
    const el = document.createElement('button')
    el.type = 'button'
    el.className = `cm-stmt-gutter-mark cm-stmt-gutter-mark--${mark.status}`
    el.dataset.statementIndex = String(mark.statementIndex)
    el.dataset.rangeStart = String(mark.range.start)
    el.dataset.rangeEnd = String(mark.range.end)
    el.dataset.status = mark.status
    const label = i18n.global.t(
      mark.status === 'error' ? 'dashboard.viewStatementError' : 'dashboard.viewStatementResult'
    )
    el.setAttribute('aria-label', label)
    el.title = label
    // Do not let the gutter mousedown move the editor selection before our click jump.
    el.addEventListener('mousedown', (event) => event.preventDefault())
    // Same outline glyphs as log / execution-strip (Arco IconCheckCircle / IconCloseCircle).
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 48 48')
    svg.setAttribute('width', '14')
    svg.setAttribute('height', '14')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '4')
    svg.setAttribute('stroke-linecap', 'butt')
    svg.setAttribute('stroke-linejoin', 'miter')
    svg.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute(
      'd',
      mark.status === 'error'
        ? 'm17.643 17.643 6.364 6.364m0 0 6.364 6.364m-6.364-6.364 6.364-6.364m-6.364 6.364-6.364 6.364M42 24c0 9.941-8.059 18-18 18S6 33.941 6 24 14.059 6 24 6s18 8.059 18 18Z'
        : 'm15 22 7 7 11.5-11.5M42 24c0 9.941-8.059 18-18 18S6 33.941 6 24 14.059 6 24 6s18 8.059 18 18Z'
    )
    svg.append(path)
    el.append(svg)
    return el
  }
}

/** Map line.from → statement mark for the statement that starts on that line. */
const buildStatusByLineFrom = (statuses: StatementStatusMark[], doc: Text) => {
  const map = new Map<number, StatementStatusMark>()
  statuses.forEach((item) => {
    const span = toExclusive(item.range, doc.length)
    if (!span) return
    const line = doc.lineAt(contentStart(doc, span.from, span.to))
    map.set(line.from, item)
  })
  return map
}

type StatementFields = {
  state: StatementDecorationState
  lineDeco: DecorationSet
  statusByLineFrom: Map<number, StatementStatusMark>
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
    // Highest priority → left of lineNumbers (Quest-style glyph margin).
    Prec.highest(
      gutter({
        class: 'cm-stmt-status-gutter',
        lineMarker: (view, line) => {
          const mark = view.state.field(field).statusByLineFrom.get(line.from)
          return mark ? new StatusGutterMarker(mark) : null
        },
        lineMarkerChange: (update) =>
          update.docChanged ||
          update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setStatementDecorations))),
      })
    ),
  ],
})

const STATEMENT_BG = 'rgba(139, 123, 168, 0.12)'

const statementDecorationTheme = EditorView.baseTheme({
  '.cm-stmt-current-line': {
    backgroundColor: STATEMENT_BG,
  },
  // Keep the whole statement range one continuous block: the cursor line also
  // keeps the statement background. Active-line feedback moves to the gutter
  // (existing .cm-activeLineGutter) plus a slim left accent.
  '.cm-stmt-current-line.cm-activeLine': {
    backgroundColor: STATEMENT_BG,
    boxShadow: 'inset 2px 0 0 var(--gpt-brand-700, #6b4f8a)',
  },
  '.cm-stmt-status-gutter': {
    width: '20px',
    minWidth: '20px',
  },
  '.cm-stmt-status-gutter .cm-gutterElement': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0',
    lineHeight: 'var(--gpt-editor-line-height, 22px)',
  },
  '.cm-stmt-gutter-mark': {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '14px',
    height: '14px',
    marginLeft: '2px',
    padding: '0',
    flexShrink: '0',
    border: '0',
    borderRadius: '3px',
    background: 'transparent',
    cursor: 'pointer',
    userSelect: 'none',
  },
  '.cm-stmt-gutter-mark:hover': {
    backgroundColor: 'var(--gpt-nav-active-bg, rgba(112, 47, 237, 0.1))',
  },
  '.cm-stmt-gutter-mark:focus-visible': {
    outline: '2px solid var(--gpt-brand-700, #6b4f8a)',
    outlineOffset: '1px',
  },
  '.cm-stmt-gutter-mark svg': {
    display: 'block',
  },
  '.cm-stmt-gutter-mark--success': {
    color: 'var(--gpt-accent-ts, #00bbb2)',
  },
  '.cm-stmt-gutter-mark--error': {
    color: 'var(--danger-color, #f53f3f)',
  },
})

export const createStatementDecorationExtension = (): Extension => [statementFields, statementDecorationTheme]

/** True when editor text at sourceRange still matches the run snapshot. */
export const isSourceRangeFresh = (doc: string, range: StatementRange, queryText: string): boolean => {
  if (!queryText || range.start < 0 || range.end < range.start || range.start >= doc.length) {
    return false
  }
  const slice = doc.slice(range.start, Math.min(range.end + 1, doc.length)).trim()
  return slice === queryText.trim()
}
