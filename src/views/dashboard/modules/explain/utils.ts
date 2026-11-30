export const CARD_DIMENSIONS = {
  width: 260,
  minHeight: 40,
  progressBarHeight: 30,
  singleMetricHeight: 20,
  expandedBaseHeight: 25,
  metricLineHeight: 18,
  padding: 20, // Padding between nodes
  horizontalPadding: 60, // Add this new parameter for horizontal spacing
}

export function formatNumber(value) {
  return new Intl.NumberFormat().format(value)
}

export function formatTimeValue(nanoseconds) {
  if (nanoseconds === undefined || nanoseconds === null) return '0'

  if (nanoseconds < 1000) return `${nanoseconds}ns`
  if (nanoseconds < 1000000) return `${(nanoseconds / 1000).toFixed(2)}μs`
  if (nanoseconds < 1000000000) return `${(nanoseconds / 1000000).toFixed(2)}ms`
  return `${(nanoseconds / 1000000000).toFixed(2)}s`
}

export function formatMetricValue(key, value) {
  if (typeof value === 'number') {
    if (key.includes('elapsed_compute')) {
      return formatTimeValue(value)
    }

    return formatNumber(value)
  }
  return value
}

export function getProgressColor(percentage) {
  if (percentage < 20) return 'var(--success-color)'
  if (percentage < 80) return 'var(--warning-color)'
  return 'var(--danger-color)'
}

export function formatMetricName(key: string): string {
  const map: Record<string, string> = {
    output_rows: 'Rows',
    elapsed_compute: 'Duration',
  }
  return (
    map[key] ||
    key
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  )
}

// A stage row is `[stage, nodeIndex, plan_json_string]`; rows without a JSON plan (footers) are ignored.
export type StageRow = [number, number, string]

// Plan JSON of a stage row, or null when the row is not a valid plan object (bad import, backend error
// text). Every view skips such rows instead of throwing.
export const parseStagePlan = (planStr: unknown): any | null => {
  if (typeof planStr !== 'string' || !planStr.startsWith('{')) return null
  try {
    const plan = JSON.parse(planStr)
    return plan && typeof plan === 'object' ? plan : null
  } catch {
    return null
  }
}

// Physical compute node ids that executed this stage, ascending.
export function getStageNodeIds(rows: StageRow[]): number[] {
  if (!rows?.length) return []
  return [...new Set(rows.map((row) => row[1]))].sort((a, b) => a - b)
}

// Rows and Duration are always drawn as progress bars, so they are not offered as extra metrics.
export const FIXED_EXPLAIN_METRICS = ['output_rows', 'elapsed_compute']

// Numeric metric keys in this stage that are not already shown as bars, sorted alphabetically.
export function getStageMetricKeys(rows: StageRow[]): string[] {
  const keys = new Set<string>()
  const walk = (node: any) => {
    if (!node) return
    Object.entries(node.metrics || {}).forEach(([key, value]) => {
      if (typeof value === 'number' && !FIXED_EXPLAIN_METRICS.includes(key)) keys.add(key)
    })
    node.children?.forEach(walk)
  }
  rows?.forEach((row) => walk(parseStagePlan(row[2])))
  return [...keys].sort((a, b) => a.localeCompare(b))
}

// ---------------------------------------------------------------------------------------------
// Plan alignment
//
// A stage row is `[stage, node, plan_json]`. A node can run several plan trees in one stage (e.g. both
// inputs of a JOIN) and nothing in the data says which tree is which: they are just rows with the same
// stage and node. To compare "the same plan" across nodes we derive a plan slot per tree:
//
//   slot key     = [root name, root param]   (a Scan root ignores param: it carries node specific region info)
//   slot ordinal = how many plans with the same slot key this node has already had (server order)
//   slot id      = `${key}#${ordinal}`
//
// Plans whose root name/param differ are matched by content. Plans that are identical (e.g. a self-join)
// can only be matched by order, and that is only trustworthy when every node that ran them ran the same
// number. If node A has two identical plans and node B one, nothing says which of the two B's is, so B's
// plans are NOT given an ordinal: each goes to an ambiguous slot of its own (`${key}#?${node}:${n}`, shown as
// `#?`) that is never lined up with a plan of another node, numbered or not.
// ---------------------------------------------------------------------------------------------

// Root operators that read storage carry node specific text in `param` (region id, file list).
const isScanOperator = (name: string): boolean => /Scan/.test(name)

const slotKeyOf = (plan: any): string =>
  JSON.stringify([plan.name ?? '', isScanOperator(plan.name ?? '') ? '' : plan.param ?? ''])

export interface StagePlanSlotLabel {
  // Only set when the stage has several plans whose roots share a name but differ in param.
  param: string
  // 1-based occurrence number; 0 when the plan is not repeated and needs no number, or is ambiguous.
  ordinal: number
  // The node ran fewer identical plans than other nodes, so the number cannot be known (shown as `#?`).
  ambiguous: boolean
}

// `#2` for a numbered plan, `#?` for an ambiguous one, empty when no number is needed.
export const planOrdinalText = (label: StagePlanSlotLabel): string => {
  if (label.ambiguous) return '#?'
  return label.ordinal > 0 ? `#${label.ordinal}` : ''
}

export interface StagePlanSlot {
  id: string
  key: string
  // 0-based occurrence among plans with the same key on one node.
  ordinal: number
  // See StagePlanSlotLabel.ambiguous.
  ambiguous: boolean
  name: string
  // Root param of the first plan seen in this slot (for display).
  param: string
  // node -> plan tree this node ran for this slot.
  byNode: Map<number, any>
  label: StagePlanSlotLabel
}

export interface StageAlignment {
  slots: StagePlanSlot[]
  // Lets a view that draws raw rows (the chart) find the slot of a row, using the whole stage.
  slotByRow: Map<StageRow, StagePlanSlot>
  nodeIds: number[]
}

const labelSlots = (slots: StagePlanSlot[]) => {
  const byName = new Map<string, StagePlanSlot[]>()
  slots.forEach((slot) => {
    const list = byName.get(slot.name) ?? []
    list.push(slot)
    byName.set(slot.name, list)
  })

  slots.forEach((slot) => {
    const sameName = byName.get(slot.name) ?? []
    if (sameName.length <= 1) {
      slot.label = { param: '', ordinal: 0, ambiguous: false }
      return
    }
    const distinctKeys = new Set(sameName.map((item) => item.key)).size
    const sameKey = sameName.filter((item) => item.key === slot.key).length
    slot.label = {
      param: distinctKeys > 1 ? slot.param : '',
      ordinal: !slot.ambiguous && sameKey > 1 ? slot.ordinal + 1 : 0,
      ambiguous: slot.ambiguous,
    }
  })
}

// Group the plans of a whole stage into slots. Always pass the whole stage, not a node or root filtered
// subset, so that the ordinals do not change when the user filters.
export function alignStagePlans(rows: StageRow[]): StageAlignment {
  const parsed: Array<{ row: StageRow; node: number; key: string; plan: any }> = []
  rows?.forEach((row) => {
    const plan = parseStagePlan(row[2])
    if (plan) parsed.push({ row, node: row[1], key: slotKeyOf(plan), plan })
  })

  // How many plans of each key every node ran. The most any node ran is how many there really are; a node
  // that ran some but fewer cannot tell us which ones it ran.
  const countByKey = new Map<string, Map<number, number>>()
  parsed.forEach(({ node, key }) => {
    const counts = countByKey.get(key) ?? new Map<number, number>()
    counts.set(node, (counts.get(node) ?? 0) + 1)
    countByKey.set(key, counts)
  })
  const maxByKey = new Map<string, number>()
  countByKey.forEach((counts, key) => maxByKey.set(key, Math.max(...counts.values())))

  const slots = new Map<string, StagePlanSlot>()
  const slotByRow = new Map<StageRow, StagePlanSlot>()
  const seenByNode = new Map<number, Map<string, number>>()

  parsed.forEach(({ row, node, key, plan }) => {
    const seen = seenByNode.get(node) ?? new Map<string, number>()
    seenByNode.set(node, seen)
    const ordinal = seen.get(key) ?? 0
    seen.set(key, ordinal + 1)

    const ambiguous = (countByKey.get(key)?.get(node) ?? 0) < (maxByKey.get(key) ?? 0)
    // An ambiguous plan can not be matched with any plan of another node, so its slot belongs to its node.
    const id = ambiguous ? `${key}#?${node}:${ordinal}` : `${key}#${ordinal}`
    let slot = slots.get(id)
    if (!slot) {
      slot = {
        id,
        key,
        ordinal,
        ambiguous,
        name: plan.name ?? '',
        param: plan.param ?? '',
        byNode: new Map(),
        label: { param: '', ordinal: 0, ambiguous: false },
      }
      slots.set(id, slot)
    }
    slot.byNode.set(node, plan)
    slotByRow.set(row, slot)
  })

  // Keys keep their order of first appearance; within a key the numbered plans come before the ambiguous ones.
  const byKey = new Map<string, StagePlanSlot[]>()
  slots.forEach((slot) => byKey.set(slot.key, [...(byKey.get(slot.key) ?? []), slot]))
  const slotList = [...byKey.values()].flatMap((group) => [
    ...group.filter((slot) => !slot.ambiguous),
    ...group.filter((slot) => slot.ambiguous),
  ])
  labelSlots(slotList)
  return { slots: slotList, slotByRow, nodeIds: getStageNodeIds(rows) }
}

export interface AlignedOperator {
  // Unique across the stage: `${slot id}/${path}`, where every level of the path that has same-index siblings
  // also carries the operator name (`0~SortExec/0`), so equal paths under different parents stay apart.
  key: string
  // Child indexes from the root, e.g. '' (root), '0', '0/1'. Operator names are not part of it, because
  // siblings can share a name (both inputs of a HashJoinExec are RepartitionExec).
  path: string
  depth: number
  name: string
  // Param of the first node that has this operator (for display).
  param: string
  // Name with tree drawing characters.
  step: string
  // node -> operator this node ran at this position; a node that lacks it has no entry.
  byNode: Map<number, any>
  // Some node that ran the plan did not run this operator, i.e. the plan shape differs between nodes.
  shapeDiff: boolean
}

export interface AlignedOperatorTree extends AlignedOperator {
  children: AlignedOperatorTree[]
}

interface MergedOperator {
  name: string
  param: string
  index: number
  children: MergedOperator[]
  byNode: Map<number, any>
}

// Add one node's tree to the merged tree. Children match by position and name; an operator that exists
// on only some nodes still gets its own row.
const mergeOperator = (merged: MergedOperator, node: number, operator: any) => {
  merged.byNode.set(node, operator)
  const children: any[] = operator.children ?? []
  children.forEach((child, index) => {
    let target = merged.children.find((item) => item.index === index && item.name === child.name)
    if (!target) {
      target = { name: child.name ?? '', param: child.param ?? '', index, children: [], byNode: new Map() }
      merged.children.push(target)
    }
    mergeOperator(target, node, child)
  })
}

// Params of one operator position grouped by value, e.g. a scan's region and files differ per node while a
// filter expression is usually the same everywhere. Nodes without a param are left out; groups follow the
// first node of each value.
export interface NodeParamGroup {
  nodes: number[]
  param: string
}

export function groupNodeParams(byNode: Map<number, any>): NodeParamGroup[] {
  const groups = new Map<string, number[]>()
  ;[...byNode.keys()]
    .sort((a, b) => a - b)
    .forEach((node) => {
      const param = byNode.get(node)?.param
      if (typeof param !== 'string' || param === '') return
      const nodes = groups.get(param)
      if (nodes) nodes.push(node)
      else groups.set(param, [node])
    })
  return [...groups].map(([param, nodes]) => ({ nodes, param }))
}

// The plan of a slot as one tree: the union over the nodes that ran it, children in plan order. An operator
// that only some nodes ran is kept and flagged with `shapeDiff`.
export function getSlotTree(slot: StagePlanSlot): AlignedOperatorTree {
  const root: MergedOperator = { name: slot.name, param: slot.param, index: 0, children: [], byNode: new Map() }
  slot.byNode.forEach((plan, node) => mergeOperator(root, node, plan))

  const build = (
    merged: MergedOperator,
    parentPath: string | null,
    parentKeyPath: string,
    siblings: MergedOperator[],
    depth: number,
    isLast: boolean,
    treePrefix: string
  ): AlignedOperatorTree => {
    let path = ''
    if (parentPath !== null) path = parentPath ? `${parentPath}/${merged.index}` : `${merged.index}`
    const sharesIndex = siblings.filter((item) => item.index === merged.index).length > 1
    // `path` is what a position is called; `keyPath` also names the operator wherever one position holds several.
    let keyPath = ''
    if (parentPath !== null) {
      const segment = `${merged.index}${sharesIndex ? `~${merged.name}` : ''}`
      keyPath = parentKeyPath ? `${parentKeyPath}/${segment}` : segment
    }
    const linePrefix = depth > 0 ? `${treePrefix}${isLast ? '└─ ' : '├─ '}` : ''

    let childPrefix = ''
    if (depth > 0) childPrefix = `${treePrefix}${isLast ? '   ' : '│  '}`
    const children = [...merged.children].sort((a, b) => a.index - b.index)

    return {
      key: `${slot.id}/${keyPath}`,
      path,
      depth,
      name: merged.name,
      param: merged.param,
      step: `${linePrefix}${merged.name}`,
      byNode: merged.byNode,
      shapeDiff: merged.byNode.size < slot.byNode.size,
      children: children.map((child, position) =>
        build(child, path, keyPath, children, depth + 1, position === children.length - 1, childPrefix)
      ),
    }
  }
  return build(root, null, '', [root], 0, true, '')
}

// One row per operator position of a slot (see getSlotTree), depth first, parent before children, with the
// same tree characters as a single plan.
export function getSlotOperators(slot: StagePlanSlot): AlignedOperator[] {
  const result: AlignedOperator[] = []
  const visit = (operator: AlignedOperatorTree) => {
    const { children, ...row } = operator
    result.push(row)
    children.forEach(visit)
  }
  visit(getSlotTree(slot))
  return result
}

// Whether any operator of the slot was not run by every node that ran the slot.
export const slotHasShapeDiff = (tree: AlignedOperatorTree): boolean =>
  tree.shapeDiff || tree.children.some(slotHasShapeDiff)

// ---------------------------------------------------------------------------------------------
// Per node distribution of one operator (the chart's node strip)
// ---------------------------------------------------------------------------------------------

export interface OperatorNodeValue {
  node: number
  // False when the node ran the plan but not this operator, or did not run the plan at all.
  ran: boolean
  // Metric value; null when the node did not run the operator or does not report the metric.
  value: number | null
  rows: number | null
  param: string
}

export interface OperatorSummary {
  // One entry per requested node, ascending.
  values: OperatorNodeValue[]
  max: number
  median: number
  // Node with the largest value; null when there is nothing to single out (see `flat`).
  hotNode: number | null
  rowsTotal: number
  // Too small or too even to call one node slow: no hot node.
  flat: boolean
}

// Below this share of the stage maximum an operator is noise (e.g. 10ns vs 11ns).
const FLAT_STAGE_SHARE = 0.01
// The slowest node must be at least this much slower than the median to be called out.
const FLAT_MAX_TO_MEDIAN = 1.2

const operatorMetric = (operator: any, metric: string): number | null => {
  if (!operator) return null
  if (typeof operator[metric] === 'number') return operator[metric]
  const value = operator.metrics?.[metric]
  return typeof value === 'number' ? value : null
}

const medianOf = (sorted: number[]): number => {
  if (!sorted.length) return 0
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// Values of one operator on the given nodes. `stageMax` is the largest value of the metric in the whole stage;
// it only decides whether the operator is too small to have a hot node.
export function summarizeOperator(
  byNode: Map<number, any>,
  { nodes, metric = 'elapsed_compute', stageMax = 0 }: { nodes: number[]; metric?: string; stageMax?: number }
): OperatorSummary {
  const values = [...nodes]
    .sort((a, b) => a - b)
    .map((node) => {
      const operator = byNode.get(node)
      return {
        node,
        ran: operator !== undefined,
        value: operatorMetric(operator, metric),
        rows: operatorMetric(operator, 'output_rows'),
        param: typeof operator?.param === 'string' ? operator.param : '',
      }
    })

  const reported = values.filter((item) => item.value !== null)
  const sorted = reported.map((item) => item.value as number).sort((a, b) => a - b)
  const max = sorted.length ? sorted[sorted.length - 1] : 0
  const median = medianOf(sorted)
  const flat =
    reported.length < 2 ||
    max <= 0 ||
    (stageMax > 0 && max < stageMax * FLAT_STAGE_SHARE) ||
    (median > 0 && max / median < FLAT_MAX_TO_MEDIAN)
  const hot = flat ? undefined : reported.find((item) => item.value === max)

  return {
    values,
    max,
    median,
    hotNode: hot ? hot.node : null,
    rowsTotal: values.reduce((sum, item) => sum + (item.rows ?? 0), 0),
    flat,
  }
}

// Compact key-metrics bar: neutral fill, and only the slowest operator (100%) is flagged.
export const keyBarColor = (percentage: number): string => {
  return percentage >= 100 ? 'var(--gpt-danger)' : 'var(--gpt-brand-700)'
}
