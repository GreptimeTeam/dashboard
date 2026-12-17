import { cursorLiteral, DEFAULT_SCROLL_PAGE_SIZE, type KeysetOrderDir } from './time-keyset'
import { maskSqlLiterals, topLevelSql } from './sql-top-level'

// Separate from the preview limit. If a page splits rows with identical cursor
// values, fetch the tied group with one extra row to detect an incomplete group.
export const MAX_BOUNDARY_ROWS = 10_000

const IDENT = '(?:"(?:[^"]|"")*"|`(?:[^`]|``)*`|[A-Za-z_][\\w$]*)'
const REF = String.raw`(?:${IDENT}\s*\.\s*)*${IDENT}`
const REFERENCE = new RegExp(String.raw`^${REF}$`)
const SOURCE = new RegExp(String.raw`^((?:${IDENT}\s*\.\s*){0,2}${IDENT})(?:\s+(?:AS\s+)?${IDENT})?$`, 'i')
const ORDER = new RegExp(String.raw`^(${REF})(?:\s+(ASC|DESC))?(?:\s+NULLS\s+(FIRST|LAST))?$`, 'i')
const NOW = /(?<![\p{L}\p{N}_$@#.])NOW\s*\(\s*\)/giu
const UNSUPPORTED_FILTER =
  /\b(?:SELECT|WITH|CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME|LOCALTIME|LOCALTIMESTAMP|SYSDATE)\b|\b(?:NOW|RANDOM|RAND|UUID|TODAY)\s*\(|[;$]/i
const ORDER_TYPES =
  /^(?:Timestamp(?:Second|Millisecond|Microsecond|Nanosecond)|Timestamp(?:\([0369]\))?|U?Int(?:8|16|32|64)|String|Varchar|Text|Boolean)$/i

type OrderColumn = { name: string; sql: string; direction: KeysetOrderDir; nullsFirst: boolean }
type CursorColumn = OrderColumn & { dataType: string; nullable: boolean }
export type PagingSchemaColumn = { name: string; dataType: string; nullable: boolean; semanticType?: string }

type TimeSelect = {
  table: string
  beforeOrder: string
  whereIndex?: number
  fromIndex: number
  orderSql: string
  ordering: OrderColumn[]
  clockRanges: { start: number; end: number }[]
}

export type TimePagingPlan = {
  beforeOrder: string
  whereIndex?: number
  countSql: string
  orderSql: string
  ordering: CursorColumn[]
  pageSize: number
}

function columnName(ref: string): string {
  const tokens = ref.match(new RegExp(IDENT, 'g')) || []
  const name = tokens[tokens.length - 1]
  if (name.startsWith('"')) return name.slice(1, -1).replace(/""/g, '"')
  if (name.startsWith('`')) return name.slice(1, -1).replace(/``/g, '`')
  return name.toLowerCase()
}

function splitList(sql: string): string[] {
  const commas = Array.from(topLevelSql(sql).matchAll(/,/g), (match) => match.index ?? 0)
  return [-1, ...commas].map((start, index) => sql.slice(start + 1, commas[index]).trim())
}

/** Only direct projections from one physical table can inherit its column roles. */
export function directTableSource(statement: string) {
  const sql = maskSqlLiterals(statement, true).trim().replace(/;$/, '')
  const flat = topLevelSql(sql)
  const select = /^SELECT\b/i.exec(flat)
  const from = /\bFROM\b/i.exec(flat)
  if (!select || !from || /;|\b(?:UNION|INTERSECT|EXCEPT|JOIN|GROUP|HAVING)\b/i.test(flat)) return null
  const fields = sql.slice(select[0].length, from.index).trim()
  if (fields !== '*' && !splitList(fields).every((field) => REFERENCE.test(field))) return null
  const start = from.index + from[0].length
  const end = /\b(?:WHERE|ORDER\s+BY|LIMIT|OFFSET|FETCH)\b/i.exec(flat.slice(start))
  const source = SOURCE.exec(sql.slice(start, end ? start + end.index : undefined).trim())
  if (!source) return null
  const table = source[1]
  const parts = table.match(new RegExp(IDENT, 'g')).map(columnName)
  return { table, parts }
}

/**
 * Find the insertion point for an automatic LIMIT on the outer SELECT.
 * An inner LIMIT only bounds its subquery. An outer LIMIT (including 0 or ALL)
 * or FETCH leaves the statement untouched. OFFSET alone does not cap row count.
 * Masking preserves source offsets across comments, literals and subqueries.
 */
export function selectLimitOffset(statement: string): number | null {
  const flat = topLevelSql(statement)
  if (!/^\s*(?:SELECT|WITH)\b/i.test(flat)) return null
  // WITH can introduce a write. Ignore the CTE bodies and check the outer operation.
  const operation = /\b(?:SELECT|INSERT|UPDATE|DELETE|MERGE|REPLACE|VALUES)\b/i.exec(flat)
  if (operation?.[0].toUpperCase() !== 'SELECT' || /\b(?:INTO|LIMIT|FETCH)\b/i.test(flat)) return null

  // LIMIT precedes OFFSET and locking clauses. A semicolon inside a trailing
  // line comment is masked, so a new line can safely terminate that comment.
  const tail = /\b(?:OFFSET|FOR\s+(?:NO\s+KEY\s+UPDATE|KEY\s+SHARE|UPDATE|SHARE))\b|;/i.exec(flat)
  return tail?.index ?? statement.length
}

export function isUnboundedSelect(sql: string): boolean {
  return selectLimitOffset(sql) !== null
}

/** Recognize only simple projections and direct column ordering before rewriting SQL. */
export function parseTimePagingSelect(statement: string): TimeSelect | null {
  const sql = statement.trim().replace(/;$/, '').trimEnd()
  const flat = topLevelSql(sql)
  const start = /^\s*SELECT\b/i.exec(flat)
  if (!start || /\b(?:LIMIT|FETCH)\b/i.test(flat)) return null
  if (
    /[;$]|\b(?:OFFSET|GROUP\s+BY|HAVING|UNION|INTERSECT|EXCEPT|JOIN|INTO|QUALIFY|WINDOW|FOR\s+UPDATE|FOR\s+SHARE)\b/i.test(
      flat
    )
  )
    return null

  const from = /\bFROM\b/i.exec(flat)
  const where = /\bWHERE\b/i.exec(flat)
  const order = /\bORDER\s+BY\b/i.exec(flat)
  if (
    !from ||
    !order ||
    from.index >= order.index ||
    (where && (where.index <= from.index || where.index >= order.index))
  )
    return null

  const uncommented = maskSqlLiterals(sql, true)
  const source = SOURCE.exec(uncommented.slice(from.index + from[0].length, where?.index ?? order.index).trim())
  if (!source) return null
  // DESC is sent separately. Only use the fully validated table reference there.
  const table = source[1]
  const fields = uncommented.slice(start[0].length, from.index).trim()
  const projection = fields === '*' ? null : splitList(fields)
  if (projection && projection.some((field) => !REFERENCE.test(field))) return null

  const orderStart = order.index + order[0].length
  const orderMatches = splitList(uncommented.slice(orderStart)).map((field) => ORDER.exec(field))
  if (!orderMatches.every((match): match is RegExpExecArray => match !== null)) return null
  const ordering = orderMatches.map((match) => {
    const [, ref, sort, nulls] = match
    const direction: KeysetOrderDir = sort?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC'
    return {
      name: columnName(ref),
      sql: ref,
      direction,
      nullsFirst: nulls ? nulls.toUpperCase() === 'FIRST' : direction === 'DESC',
    }
  })
  const projectedNames = projection?.map(columnName)
  if (projectedNames && ordering.some(({ name }) => projectedNames.filter((field) => field === name).length !== 1))
    return null

  const beforeOrder = sql.slice(0, order.index).trimEnd()
  const filterStart = where ? where.index + where[0].length : order.index
  const filter = sql.slice(filterStart, order.index)
  const maskedFilter = maskSqlLiterals(filter)
  const masked = maskedFilter.split('')
  const clockRanges: TimeSelect['clockRanges'] = []
  Array.from(maskedFilter.matchAll(NOW)).forEach(({ index, 0: call }) => {
    if (index == null) return
    const offset = filterStart + index
    const end = offset + call.length
    if (
      uncommented.slice(filterStart, offset).trimEnd().endsWith('.') ||
      !/^NOW\s*\(\s*\)$/i.test(uncommented.slice(offset, end))
    )
      return
    masked.fill(' ', index, index + call.length)
    clockRanges.push({ start: offset, end })
  })
  if (UNSUPPORTED_FILTER.test(masked.join(''))) return null
  return {
    table,
    beforeOrder,
    whereIndex: where?.index,
    fromIndex: from.index,
    orderSql: sql.slice(order.index),
    ordering,
    clockRanges,
  }
}

export function shapeScrollPagingSql(
  select: TimeSelect,
  schema: PagingSchemaColumn[],
  clock?: string,
  pageSize = DEFAULT_SCROLL_PAGE_SIZE
): { execSql: string; plan: TimePagingPlan } | null {
  const columns = new Map(schema.map((column) => [column.name, column]))
  const lead = columns.get(select.ordering[0].name)
  if (!lead || !/^timestamp/i.test(lead.dataType) || (select.clockRanges.length && !/^-?\d+$/.test(clock ?? '')))
    return null

  const ordering: CursorColumn[] = []
  for (let i = 0; i < select.ordering.length; i += 1) {
    const column = select.ordering[i]
    const metadata = columns.get(column.name)
    if (!metadata || !ORDER_TYPES.test(metadata.dataType)) return null
    ordering.push({ ...column, dataType: metadata.dataType, nullable: metadata.nullable })
  }
  let { beforeOrder } = select
  // Replace from right to left so the original offsets remain valid.
  select.clockRanges
    .slice()
    .reverse()
    .forEach(({ start, end }) => {
      beforeOrder = `${beforeOrder.slice(0, start)}CAST(${clock} AS TIMESTAMP(9))${beforeOrder.slice(end)}`
    })
  return {
    execSql: `${beforeOrder}\n${select.orderSql}\nLIMIT ${pageSize + 1}`,
    plan: {
      beforeOrder,
      whereIndex: select.whereIndex,
      countSql: `SELECT COUNT(*) ${beforeOrder.slice(select.fromIndex)}`,
      orderSql: select.orderSql,
      ordering,
      pageSize,
    },
  }
}

export function cursorIndexes(plan: TimePagingPlan, names: string[]): number[] {
  return plan.ordering.map(({ name }) => names.indexOf(name))
}

export function sameCursor(left: unknown[], right: unknown[], indexes: number[]): boolean {
  return indexes.every((index) => left[index] === right[index])
}

export function buildScrollPagingLoadMoreSql(plan: TimePagingPlan, cursor: unknown[], indexes: number[]) {
  const prefix: string[] = []
  const after: string[] = []
  plan.ordering.forEach(({ sql, direction, dataType, nullsFirst, nullable }, position) => {
    const value = cursor[indexes[position]]
    if (value === null) {
      if (nullsFirst) after.push([...prefix, `${sql} IS NOT NULL`].join(' AND '))
      prefix.push(`${sql} IS NULL`)
      return
    }
    const literal = cursorLiteral(dataType, value)
    const comparison = `${sql} ${direction === 'DESC' ? '<' : '>'} ${literal}`
    after.push([...prefix, nullsFirst || !nullable ? comparison : `(${comparison} OR ${sql} IS NULL)`].join(' AND '))
    prefix.push(`${sql} = ${literal}`)
  })

  const { beforeOrder, whereIndex, orderSql } = plan
  // Reuse the validated offsets. NOW replacements occur only after WHERE.
  const head =
    whereIndex === undefined
      ? `${beforeOrder}\nWHERE`
      : `${beforeOrder.slice(0, whereIndex)}WHERE (\n${beforeOrder.slice(whereIndex + 5).trim()}\n) AND`
  const query = (predicate: string) => `${head} (${predicate})\n${orderSql}`
  return {
    next: `${query(after.map((term) => `(${term})`).join(' OR ') || 'FALSE')}\nLIMIT ${plan.pageSize + 1}`,
    boundary: `${query(prefix.join(' AND '))}\nLIMIT ${MAX_BOUNDARY_ROWS + 1}`,
  }
}
