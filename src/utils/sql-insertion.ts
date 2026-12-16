export interface SqlSelection {
  from: number
  to: number
}

export interface SqlAppendPlan {
  insert: string
  selection: SqlSelection
}

/** Plan one append transaction: optional newline, SQL text, and absolute selection. */
export function planSqlAppend(
  docLength: number,
  endsWithNewline: boolean,
  code: string,
  selection?: SqlSelection
): SqlAppendPlan {
  const leadingNewline = docLength > 0 && !endsWithNewline ? '\n' : ''
  const base = docLength + leadingNewline.length
  const from = selection ? Math.max(0, Math.min(code.length, selection.from)) : code.length
  const to = selection ? Math.max(from, Math.min(code.length, selection.to)) : from
  return {
    insert: `${leadingNewline}${code}`,
    selection: { from: base + from, to: base + to },
  }
}
