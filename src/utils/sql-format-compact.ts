/** Major clause headers that sql-formatter places alone on a line. */
const CLAUSE_ONLY =
  /^(WITH|SELECT|FROM|WHERE|HAVING|ORDER BY|GROUP BY|LIMIT|OFFSET|UNION(?: ALL)?|VALUES|SET|RETURNING|INSERT INTO|DELETE FROM|UPDATE)$/i

const JOIN_LINE = /^(?:LEFT|RIGHT|INNER|FULL|CROSS)?\s*JOIN\b/i

/**
 * Tighten sql-formatter output: keep clause keywords with their body when possible,
 * and collapse short statements onto one line so a single query stays cohesive.
 */
export default function compactFormattedSql(formatted: string, oneLineMax = 120): string {
  const lines = formatted.split('\n')
  const out: string[] = []

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const trimmed = line.trim()
    const next = lines[i + 1]
    if (next != null && CLAUSE_ONLY.test(trimmed)) {
      const nextTrim = next.trim()
      const nextIsClause = CLAUSE_ONLY.test(nextTrim) || JOIN_LINE.test(nextTrim)
      if (nextTrim && !nextIsClause) {
        const indent = line.match(/^\s*/)?.[0] ?? ''
        out.push(`${indent}${trimmed} ${nextTrim}`)
        i += 1
      } else {
        out.push(line)
      }
    } else {
      out.push(line)
    }
  }

  let result = out.join('\n').trim()
  // Joining lines after a `--` line comment would comment out the rest of the statement.
  if (!result.includes('--')) {
    const oneLine = result.replace(/\s*\n\s*/g, ' ')
    if (oneLine.length <= oneLineMax) {
      result = oneLine
    }
  }
  return result.endsWith(';') ? result : `${result};`
}
