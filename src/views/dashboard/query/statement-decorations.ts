import { StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'

export interface StatementRange {
  start: number
  end: number
}

export interface StatementDecorationState {
  currentRange: StatementRange | null
}

export const setStatementDecorations = StateEffect.define<StatementDecorationState>()

const emptyState: StatementDecorationState = { currentRange: null }

const currentLineDeco = Decoration.line({ class: 'cm-stmt-current-line' })

/** Inclusive editor offsets → exclusive CodeMirror range, clamped to doc. */
const toExclusive = (range: StatementRange, docLength: number) => {
  const from = Math.max(0, Math.min(range.start, docLength))
  const to = Math.max(from, Math.min(range.end + 1, docLength))
  return from < to ? { from, to } : null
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

type StatementFields = {
  state: StatementDecorationState
  lineDeco: DecorationSet
}

const statementFields = StateField.define<StatementFields>({
  create: () => ({
    state: emptyState,
    lineDeco: Decoration.none,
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
    }
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.lineDeco),
})

const statementDecorationTheme = EditorView.baseTheme({
  '.cm-stmt-current-line': {
    backgroundColor: 'rgba(139, 123, 168, 0.12)',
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
