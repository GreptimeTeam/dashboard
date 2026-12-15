import { andWherePredicate, DEFAULT_SCROLL_PAGE_SIZE, type KeysetOrderDir } from './time-keyset'
import { maskSqlLiterals, topLevelSql } from './sql-top-level'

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
export type PagingSchemaColumn = { name: string; dataType: string; nullable: boolean }

type TimeSelect = {
  table: string
  beforeOrder: string
  fromIndex: number
  orderSql: string
  ordering: OrderColumn[]
  needsClock: boolean
}

export type TimePagingPlan = {
  beforeOrder: string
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

function nowCalls(sql: string) {
  const uncommented = maskSqlLiterals(sql, true)
  return [...maskSqlLiterals(sql).matchAll(NOW)].filter(
    ({ index, 0: call }) =>
      !uncommented.slice(0, index).trimEnd().endsWith('.') &&
      /^NOW\s*\(\s*\)$/i.test(uncommented.slice(index, index! + call.length))
  )
}

function splitList(sql: string): string[] {
  const commas = Array.from(topLevelSql(sql).matchAll(/,/g), (match) => match.index!)
  return [-1, ...commas].map((start, index) => sql.slice(start + 1, commas[index]).trim())
}

export function isUnboundedSelect(sql: string): boolean {
  const flat = topLevelSql(sql).trimStart()
  return /^(?:SELECT|WITH)\b/i.test(flat) && !/\b(?:LIMIT|FETCH)\b/i.test(flat)
}

/** Recognize only simple projections and direct column ordering before rewriting SQL. */
export function parseTimePagingSelect(statement: string): TimeSelect | null {
  const sql = statement.trim().replace(/;$/, '').trimEnd()
  const flat = topLevelSql(sql)
  if (!isUnboundedSelect(sql) || !/^\s*SELECT\b/i.test(flat)) return null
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
  const fields = uncommented.slice(/^\s*SELECT\b/i.exec(flat)![0].length, from.index).trim()
  const projection = fields === '*' ? null : splitList(fields)
  if (projection && projection.some((field) => !REFERENCE.test(field))) return null

  const orderStart = order.index + order[0].length
  const orderMatches = splitList(uncommented.slice(orderStart)).map((field) => ORDER.exec(field))
  if (orderMatches.some((match) => !match)) return null
  const ordering = orderMatches.map((match) => {
    const [, ref, sort, nulls] = match!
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
  const filter = where ? sql.slice(where.index + where[0].length, order.index) : ''
  const timeCalls = nowCalls(filter)
  const masked = maskSqlLiterals(filter).split('')
  timeCalls.forEach(({ index, 0: call }) => masked.fill(' ', index, index! + call.length))
  if (UNSUPPORTED_FILTER.test(masked.join(''))) return null
  return {
    table,
    beforeOrder,
    fromIndex: from.index,
    orderSql: sql.slice(order.index),
    ordering,
    needsClock: timeCalls.length > 0,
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
  if (!lead || !/^timestamp/i.test(lead.dataType) || (select.needsClock && !/^-?\d+$/.test(clock ?? ''))) return null

  const ordering: CursorColumn[] = []
  for (const column of select.ordering) {
    const metadata = columns.get(column.name)
    if (!metadata || !ORDER_TYPES.test(metadata.dataType)) return null
    ordering.push({ ...column, dataType: metadata.dataType, nullable: metadata.nullable })
  }
  let beforeOrder = select.beforeOrder
  if (select.needsClock) {
    const matches = nowCalls(beforeOrder)
    for (const match of matches.reverse()) {
      const start = match.index!
      // NOW returns a timestamp. Keep that type for comparison and interval arithmetic.
      beforeOrder = `${beforeOrder.slice(0, start)}CAST(${clock} AS TIMESTAMP(9))${beforeOrder.slice(
        start + match[0].length
      )}`
    }
  }
  return {
    execSql: `${beforeOrder}\n${select.orderSql}\nLIMIT ${pageSize + 1}`,
    plan: {
      beforeOrder,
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

const TIMESTAMP_PRECISIONS: Record<string, number> = { second: 0, millisecond: 3, microsecond: 6, nanosecond: 9 }

function cursorLiteral(dataType: string, value: unknown): string {
  const type = dataType.toLowerCase()
  if (/^(string|varchar|text)$/.test(type) && typeof value === 'string') {
    return `'${value.replace(/'/g, "''")}'`
  }
  if (type === 'boolean' && typeof value === 'boolean') return String(value)
  const integer = typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value))
  if (integer && /^-?\d+$/.test(String(value))) {
    if (type.startsWith('timestamp')) {
      const precision = TIMESTAMP_PRECISIONS[type.slice('timestamp'.length)] ?? Number(/\((\d)\)/.exec(type)?.[1] ?? 3)
      return `CAST(${value} AS TIMESTAMP(${precision}))`
    }
    return String(value)
  }
  throw new Error(`Unsupported ${dataType} cursor value`)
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

  const query = (predicate: string) => andWherePredicate(`${plan.beforeOrder}\n${plan.orderSql}`, predicate)
  return {
    next: `${query(after.map((term) => `(${term})`).join(' OR ') || 'FALSE')}\nLIMIT ${plan.pageSize + 1}`,
    boundary: query(prefix.join(' AND ')),
  }
}
