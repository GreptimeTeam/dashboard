/**
 * Lightweight SQL scanners used by client-side SQL rewriting (paging/keyset).
 *
 * They only need to preserve offsets — never parse a full grammar. Quoted
 * literals, quoted identifiers and comments are replaced by spaces so keyword
 * matching cannot hit text inside them. Offsets stay aligned with the input.
 */
export function maskSqlLiterals(sql: string, keepQuoted = false): string {
  const chars = sql.split('')
  let index = 0

  while (index < chars.length) {
    const char = sql[index]
    const next = sql[index + 1]

    if (char === '-' && next === '-') {
      chars[index] = ' '
      chars[index + 1] = ' '
      index += 2
      while (index < chars.length && sql[index] !== '\n' && sql[index] !== '\r') {
        chars[index] = ' '
        index += 1
      }
      continue
    }

    if (char === '/' && next === '*') {
      let depth = 1
      chars[index] = ' '
      chars[index + 1] = ' '
      index += 2
      while (index < chars.length && depth > 0) {
        if (sql[index] === '/' && sql[index + 1] === '*') {
          depth += 1
          chars[index] = ' '
          chars[index + 1] = ' '
          index += 2
          continue
        }
        if (sql[index] === '*' && sql[index + 1] === '/') {
          depth -= 1
          chars[index] = ' '
          chars[index + 1] = ' '
          index += 2
          continue
        }
        chars[index] = ' '
        index += 1
      }
      continue
    }

    if (char === '$' && !/[\w$]/.test(sql[index - 1] || '')) {
      const delimiter = /^\$(?:[A-Za-z_][\w]*)?\$/.exec(sql.slice(index))?.[0]
      if (delimiter) {
        const closing = sql.indexOf(delimiter, index + delimiter.length)
        const end = closing < 0 ? sql.length : closing + delimiter.length
        if (!keepQuoted) chars.fill(' ', index, end)
        index = end
        continue
      }
    }

    if (char === "'" || char === '"' || char === '`') {
      const quote = char
      const start = index
      const escaped = quote === "'" && /(?:^|[^\w$])e$/i.test(sql.slice(Math.max(0, start - 2), start))
      index += 1
      while (index < chars.length) {
        const current = sql[index]
        if (escaped && current === '\\' && index + 1 < chars.length) {
          index += 2
          continue
        }
        if (current === quote) {
          // SQL escapes a quote by doubling it.
          if (sql[index + 1] === quote) {
            index += 2
            continue
          }
          index += 1
          break
        }
        index += 1
      }
      if (!keepQuoted) chars.fill(' ', start, index)
      continue
    }

    index += 1
  }

  return chars.join('')
}

/**
 * Literal/comment-masked SQL with nested parenthesis content hidden as well.
 * Top-level clause keywords and commas are still present; tokens inside
 * subqueries / window expressions / function arguments are spaces.
 */
export function topLevelSql(sql: string): string {
  const masked = maskSqlLiterals(sql)
  const chars = masked.split('')
  let depth = 0

  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]
    if (char === '(') {
      if (depth > 0) chars[index] = ' '
      depth += 1
    } else if (char === ')') {
      depth = Math.max(0, depth - 1)
      if (depth > 0) chars[index] = ' '
    } else if (depth > 0) {
      chars[index] = ' '
    }
  }

  return chars.join('')
}
