import { describe, expect, it } from 'vitest'
import {
  alignStagePlans,
  getSlotOperators,
  getSlotTree,
  groupNodeParams,
  parseStagePlan,
  planOrdinalText,
  slotHasShapeDiff,
  summarizeOperator,
  type StageRow,
} from './utils'

const op = (name: string, param = '', rows = 0, children: any[] = []) => ({
  name,
  param,
  output_rows: rows,
  elapsed_compute: rows * 10,
  metrics: {},
  children,
})

const scanPlan = (filter: string, rows: number, region = 'region=1') =>
  op('FilterExec', filter, rows, [op('CooperativeExec', '', 0, [op('UnorderedScan', region, rows)])])

const row = (stage: number, node: number, plan: any): StageRow => [stage, node, JSON.stringify(plan)]

describe('alignStagePlans', () => {
  it('aligns plans with different root params by content', () => {
    const rows: StageRow[] = [
      row(1, 0, scanPlan('a IS NOT NULL', 10)),
      row(1, 1, scanPlan('a IS NOT NULL', 11)),
      row(1, 0, scanPlan('b IS NOT NULL', 20)),
      row(1, 1, scanPlan('b IS NOT NULL', 21)),
    ]
    const { slots } = alignStagePlans(rows)

    expect(slots).toHaveLength(2)
    expect([...slots[0].byNode.keys()]).toEqual([0, 1])
    expect(slots[0].param).toBe('a IS NOT NULL')
    expect(slots[1].param).toBe('b IS NOT NULL')
    // Same name, different param: the param tells the roots apart, no number needed.
    expect(slots.map((slot) => slot.label)).toEqual([
      { param: 'a IS NOT NULL', ordinal: 0, ambiguous: false },
      { param: 'b IS NOT NULL', ordinal: 0, ambiguous: false },
    ])
  })

  it('keeps content matching when a node lacks one of the plans', () => {
    const rows: StageRow[] = [
      row(1, 0, scanPlan('a IS NOT NULL', 10)),
      row(1, 1, scanPlan('a IS NOT NULL', 11)),
      row(1, 0, scanPlan('b IS NOT NULL', 20)),
      // node 1 has no plan for b
    ]
    const { slots } = alignStagePlans(rows)

    expect(slots).toHaveLength(2)
    expect([...slots[0].byNode.keys()]).toEqual([0, 1])
    expect([...slots[1].byNode.keys()]).toEqual([0])
  })

  it('numbers identical plans (self-join) by occurrence on each node', () => {
    const rows: StageRow[] = [
      row(1, 0, scanPlan('Et@1 IS NOT NULL', 10)),
      row(1, 1, scanPlan('Et@1 IS NOT NULL', 11)),
      row(1, 0, scanPlan('Et@1 IS NOT NULL', 20)),
      row(1, 1, scanPlan('Et@1 IS NOT NULL', 21)),
    ]
    const { slots, slotByRow } = alignStagePlans(rows)

    expect(slots).toHaveLength(2)
    expect(slots.map((slot) => slot.label)).toEqual([
      { param: '', ordinal: 1, ambiguous: false },
      { param: '', ordinal: 2, ambiguous: false },
    ])
    expect(slots[0].byNode.get(0).output_rows).toBe(10)
    expect(slots[1].byNode.get(1).output_rows).toBe(21)
    expect(slotByRow.get(rows[2])).toBe(slots[1])
  })

  it('does not number the plan of a node that ran fewer identical plans than others', () => {
    const rows: StageRow[] = [
      row(1, 0, scanPlan('x', 10)),
      row(1, 1, scanPlan('x', 11)),
      row(1, 0, scanPlan('x', 20)),
      // node 1 ran only one of the two identical plans: nothing says whether it is the first or the second
    ]
    const { slots, slotByRow } = alignStagePlans(rows)

    expect(slots).toHaveLength(3)
    // Numbered plans only hold nodes that ran all of them; the ambiguous one comes last and stands alone.
    expect(slots.map((slot) => slot.ambiguous)).toEqual([false, false, true])
    expect([...slots[0].byNode.keys()]).toEqual([0])
    expect([...slots[1].byNode.keys()]).toEqual([0])
    expect([...slots[2].byNode.keys()]).toEqual([1])
    expect(slots.map((slot) => planOrdinalText(slot.label))).toEqual(['#1', '#2', '#?'])
    expect(slotByRow.get(rows[1])).toBe(slots[2])
  })

  it('still numbers the nodes that ran every identical plan next to an ambiguous one', () => {
    const rows: StageRow[] = [
      row(1, 0, scanPlan('x', 10)),
      row(1, 1, scanPlan('x', 11)),
      row(1, 2, scanPlan('x', 12)),
      row(1, 0, scanPlan('x', 20)),
      row(1, 2, scanPlan('x', 22)),
    ]
    const { slots } = alignStagePlans(rows)

    expect([...slots[0].byNode.keys()]).toEqual([0, 2])
    expect([...slots[1].byNode.keys()]).toEqual([0, 2])
    expect(slots[2].ambiguous).toBe(true)
    expect([...slots[2].byNode.keys()]).toEqual([1])
  })

  it('does not pair the ambiguous plans of different nodes with each other as a numbered plan', () => {
    const rows: StageRow[] = [
      row(1, 0, scanPlan('x', 10)),
      row(1, 0, scanPlan('x', 20)),
      row(1, 0, scanPlan('x', 30)),
      row(1, 1, scanPlan('x', 11)),
      row(1, 2, scanPlan('x', 12)),
      row(1, 2, scanPlan('x', 22)),
    ]
    const { slots } = alignStagePlans(rows)
    const ambiguous = slots.filter((slot) => slot.ambiguous)

    // 3 plans really exist (node 0); nodes 1 and 2 ran fewer, so none of theirs is numbered.
    expect(slots.filter((slot) => !slot.ambiguous).map((slot) => [...slot.byNode.keys()])).toEqual([[0], [0], [0]])
    // One slot per ambiguous plan (node 1 ran one, node 2 ran two); none is shared between nodes.
    expect(ambiguous.map((slot) => planOrdinalText(slot.label))).toEqual(['#?', '#?', '#?'])
    expect(ambiguous.map((slot) => [...slot.byNode.keys()])).toEqual([[1], [2], [2]])
  })

  it('keeps every ambiguous plan in a slot of its own, even when several nodes ran fewer plans', () => {
    // node 0 ran 3 identical plans, node 1 ran 2, node 2 ran 1: nothing says which of node 0's plans they were.
    const rows: StageRow[] = [
      row(1, 0, scanPlan('x', 1)),
      row(1, 0, scanPlan('x', 2)),
      row(1, 0, scanPlan('x', 3)),
      row(1, 1, scanPlan('x', 4)),
      row(1, 1, scanPlan('x', 5)),
      row(1, 2, scanPlan('x', 6)),
    ]
    const { slots, slotByRow } = alignStagePlans(rows)
    const ambiguous = slots.filter((slot) => slot.ambiguous)

    expect(new Set(slots.map((slot) => slot.id)).size).toBe(slots.length)
    expect(ambiguous.every((slot) => slot.byNode.size === 1)).toBe(true)
    // node 1's two plans stay apart from each other, and from node 2's.
    expect(ambiguous.map((slot) => [...slot.byNode.keys()])).toEqual([[1], [1], [2]])
    // Each row lands in a slot that holds exactly its own plan.
    rows.forEach((item) => {
      expect(slotByRow.get(item)?.byNode.get(item[1])).toEqual(JSON.parse(item[2]))
    })
  })

  it('does not flag plans when every node ran the same number, or a node ran none', () => {
    const rows: StageRow[] = [
      row(1, 0, scanPlan('x', 10)),
      row(1, 1, scanPlan('x', 11)),
      row(1, 0, scanPlan('x', 20)),
      row(1, 1, scanPlan('x', 21)),
      row(1, 2, scanPlan('y', 5)),
    ]
    const { slots } = alignStagePlans(rows)

    expect(slots.some((slot) => slot.ambiguous)).toBe(false)
  })

  it('formats the plan number text', () => {
    expect(planOrdinalText({ param: '', ordinal: 0, ambiguous: false })).toBe('')
    expect(planOrdinalText({ param: '', ordinal: 2, ambiguous: false })).toBe('#2')
    expect(planOrdinalText({ param: '', ordinal: 0, ambiguous: true })).toBe('#?')
  })

  it('ignores param for a scan root so node specific regions still align', () => {
    const rows: StageRow[] = [
      row(1, 0, op('UnorderedScan', 'region=100(1, 0), {"files": []}', 10)),
      row(1, 1, op('UnorderedScan', 'region=101(1, 1), {"files": []}', 11)),
    ]
    const { slots } = alignStagePlans(rows)

    expect(slots).toHaveLength(1)
    expect([...slots[0].byNode.keys()]).toEqual([0, 1])
    expect(slots[0].label).toEqual({ param: '', ordinal: 0, ambiguous: false })
  })

  it('needs no label for a single plan or for roots with different names', () => {
    const single = alignStagePlans([row(0, 0, op('SortExec', 'x', 1))])
    expect(single.slots[0].label).toEqual({ param: '', ordinal: 0, ambiguous: false })

    const mixed = alignStagePlans([row(0, 0, op('SortExec', '', 1)), row(0, 0, op('FilterExec', '', 1))])
    expect(mixed.slots.map((slot) => slot.label)).toEqual([
      { param: '', ordinal: 0, ambiguous: false },
      { param: '', ordinal: 0, ambiguous: false },
    ])
  })

  it('skips the footer row and rows that are not plans', () => {
    const rows = [
      row(1, 0, scanPlan('a', 1)),
      [null, null, 'Total rows: 41'],
      [1, 0, 'not json'],
    ] as unknown as StageRow[]
    const { slots, nodeIds } = alignStagePlans(rows)

    expect(slots).toHaveLength(1)
    expect(nodeIds).toContain(0)
  })
})

describe('getSlotOperators', () => {
  it('gives same-name sibling operators their own rows and metrics', () => {
    const join = (left: number, right: number) =>
      op('HashJoinExec', '', 1, [
        op('RepartitionExec', 'left', left, [op('MergeScanExec', '', left)]),
        op('RepartitionExec', 'right', right, [op('MergeScanExec', '', right)]),
      ])
    const { slots } = alignStagePlans([row(0, 0, join(7, 8))])
    const rows = getSlotOperators(slots[0])

    expect(rows.map((item) => item.path)).toEqual(['', '0', '0/0', '1', '1/0'])
    expect(new Set(rows.map((item) => item.key)).size).toBe(rows.length)
    expect(rows[1].byNode.get(0).output_rows).toBe(7)
    expect(rows[3].byNode.get(0).output_rows).toBe(8)
  })

  it('draws tree characters like a single plan', () => {
    const { slots } = alignStagePlans([row(1, 0, scanPlan('a', 1))])

    expect(getSlotOperators(slots[0]).map((item) => item.step)).toEqual([
      'FilterExec',
      '└─ CooperativeExec',
      '   └─ UnorderedScan',
    ])
  })

  it('keeps operators that only some nodes have, and leaves the other nodes empty', () => {
    const base = scanPlan('a', 10)
    const extra = op('FilterExec', 'a', 11, [
      op('CooperativeExec', '', 0, [op('UnorderedScan', 'r', 11)]),
      op('ProjectionExec', '', 11),
    ])
    const { slots } = alignStagePlans([row(1, 0, base), row(1, 1, extra)])
    const rows = getSlotOperators(slots[0])

    const projection = rows.find((item) => item.name === 'ProjectionExec')
    expect([...(projection?.byNode.keys() ?? [])]).toEqual([1])
    // Operators both nodes have are still shared.
    expect([...rows[0].byNode.keys()]).toEqual([0, 1])
  })

  it('does not merge different operators found at the same position', () => {
    const a = op('FilterExec', '', 1, [op('SortExec', '', 1)])
    const b = op('FilterExec', '', 1, [op('ProjectionExec', '', 1)])
    const { slots } = alignStagePlans([row(1, 0, a), row(1, 1, b)])
    const rows = getSlotOperators(slots[0])

    expect(rows.map((item) => item.name)).toEqual(['FilterExec', 'SortExec', 'ProjectionExec'])
    expect(new Set(rows.map((item) => item.key)).size).toBe(rows.length)
    expect([...rows[1].byNode.keys()]).toEqual([0])
    expect([...rows[2].byNode.keys()]).toEqual([1])
  })

  it('keeps keys unique when operators at the same position sit under different parents', () => {
    // Both SeqScans are child 0 of a child 0, but of a different parent on each node.
    const a = op('FilterExec', '', 1, [op('SortExec', '', 1, [op('SeqScan', 'a', 111)])])
    const b = op('FilterExec', '', 1, [op('ProjectionExec', '', 1, [op('SeqScan', 'b', 222)])])
    const { slots } = alignStagePlans([row(1, 0, a), row(1, 1, b)])
    const rows = getSlotOperators(slots[0])

    expect(rows.map((item) => item.name)).toEqual(['FilterExec', 'SortExec', 'SeqScan', 'ProjectionExec', 'SeqScan'])
    expect(new Set(rows.map((item) => item.key)).size).toBe(rows.length)
    // Each SeqScan keeps its own node.
    expect(rows.filter((item) => item.name === 'SeqScan').map((item) => [...item.byNode.keys()])).toEqual([[0], [1]])
  })
})

describe('getSlotTree', () => {
  it('has the same operators and keys as the table rows, nested', () => {
    const { slots } = alignStagePlans([row(1, 0, scanPlan('a', 1)), row(1, 1, scanPlan('a', 2))])
    const tree = getSlotTree(slots[0])
    const flat: string[] = []
    const walk = (node: any) => {
      flat.push(node.key)
      node.children.forEach(walk)
    }
    walk(tree)

    expect(flat).toEqual(getSlotOperators(slots[0]).map((item) => item.key))
    expect(tree.children[0].children[0].name).toBe('UnorderedScan')
    expect(slotHasShapeDiff(tree)).toBe(false)
  })

  it('flags operators that only some nodes ran', () => {
    const base = scanPlan('a', 10)
    const extra = op('FilterExec', 'a', 11, [
      op('CooperativeExec', '', 0, [op('UnorderedScan', 'r', 11)]),
      op('ProjectionExec', '', 11),
    ])
    const { slots } = alignStagePlans([row(1, 0, base), row(1, 1, extra)])
    const tree = getSlotTree(slots[0])

    expect(tree.shapeDiff).toBe(false)
    expect(tree.children.map((child) => [child.name, child.shapeDiff])).toEqual([
      ['CooperativeExec', false],
      ['ProjectionExec', true],
    ])
    expect(slotHasShapeDiff(tree)).toBe(true)
  })

  it('has a unique key for every operator of a tree with nested shape differences', () => {
    const a = op('FilterExec', '', 1, [op('SortExec', '', 1, [op('SeqScan', 'a', 1)])])
    const b = op('FilterExec', '', 1, [op('ProjectionExec', '', 1, [op('SeqScan', 'b', 2)])])
    const { slots } = alignStagePlans([row(1, 0, a), row(1, 1, b)])
    const flat: string[] = []
    const walk = (node: any) => {
      flat.push(node.key)
      node.children.forEach(walk)
    }
    walk(getSlotTree(slots[0]))

    expect(flat).toHaveLength(5)
    expect(new Set(flat).size).toBe(flat.length)
  })
})

describe('summarizeOperator', () => {
  const byNode = (values: Array<[number, number]>) =>
    new Map<number, any>(
      values.map(([node, ns]) => [node, { elapsed_compute: ns, output_rows: node + 1, param: `r${node}` }])
    )

  it('gives max, median and the slowest node, with values in node order', () => {
    const summary = summarizeOperator(
      byNode([
        [2, 300],
        [0, 1000],
        [1, 200],
      ]),
      { nodes: [2, 0, 1] }
    )

    expect(summary.values.map((item) => item.node)).toEqual([0, 1, 2])
    expect(summary.max).toBe(1000)
    expect(summary.median).toBe(300)
    expect(summary.hotNode).toBe(0)
    expect(summary.rowsTotal).toBe(6)
    expect(summary.values[0].param).toBe('r0')
  })

  it('takes the middle two for the median of an even count', () => {
    const summary = summarizeOperator(
      byNode([
        [0, 100],
        [1, 200],
        [2, 300],
        [3, 1000],
      ]),
      { nodes: [0, 1, 2, 3] }
    )
    expect(summary.median).toBe(250)
  })

  it('only uses the requested nodes, and leaves nodes without the operator empty', () => {
    const summary = summarizeOperator(
      byNode([
        [0, 1000],
        [1, 200],
      ]),
      { nodes: [1, 5] }
    )

    expect(summary.values).toEqual([
      { node: 1, ran: true, value: 200, rows: 2, param: 'r1' },
      { node: 5, ran: false, value: null, rows: null, param: '' },
    ])
    expect(summary.max).toBe(200)
    // One reported value: nothing to compare it with.
    expect(summary.hotNode).toBeNull()
  })

  it('reads other metrics from `metrics` and skips nodes that do not report them', () => {
    const nodes = new Map<number, any>([
      [0, { elapsed_compute: 1, metrics: { mem_used: 50 } }],
      [1, { elapsed_compute: 1, metrics: {} }],
    ])
    const summary = summarizeOperator(nodes, { nodes: [0, 1], metric: 'mem_used' })

    expect(summary.values.map((item) => item.value)).toEqual([50, null])
    expect(summary.max).toBe(50)
  })

  it('calls an operator flat when it is tiny for the stage or even across nodes', () => {
    const tiny = summarizeOperator(
      byNode([
        [0, 10],
        [1, 11],
      ]),
      { nodes: [0, 1], stageMax: 1_000_000 }
    )
    expect(tiny.flat).toBe(true)
    expect(tiny.hotNode).toBeNull()

    const even = summarizeOperator(
      byNode([
        [0, 1000],
        [1, 1050],
        [2, 990],
      ]),
      { nodes: [0, 1, 2], stageMax: 1050 }
    )
    expect(even.flat).toBe(true)

    const skewed = summarizeOperator(
      byNode([
        [0, 5000],
        [1, 1000],
        [2, 990],
      ]),
      { nodes: [0, 1, 2], stageMax: 5000 }
    )
    expect(skewed.flat).toBe(false)
    expect(skewed.hotNode).toBe(0)
  })
})

describe('groupNodeParams', () => {
  const byNode = (entries: Array<[number, string | undefined]>) =>
    new Map<number, any>(entries.map(([node, param]) => [node, { name: 'UnorderedScan', param }]))

  it('lists one group per distinct param with the nodes that share it', () => {
    const groups = groupNodeParams(
      byNode([
        [2, 'regions=[b]'],
        [0, 'regions=[a]'],
        [1, 'regions=[a]'],
      ])
    )

    expect(groups).toEqual([
      { nodes: [0, 1], param: 'regions=[a]' },
      { nodes: [2], param: 'regions=[b]' },
    ])
  })

  it('returns a single group when every node has the same param', () => {
    expect(
      groupNodeParams(
        byNode([
          [0, 'x > 1'],
          [1, 'x > 1'],
        ])
      )
    ).toEqual([{ nodes: [0, 1], param: 'x > 1' }])
  })

  it('leaves out nodes without a param', () => {
    expect(
      groupNodeParams(
        byNode([
          [0, undefined],
          [1, ''],
          [2, 'x > 1'],
        ])
      )
    ).toEqual([{ nodes: [2], param: 'x > 1' }])
    expect(groupNodeParams(byNode([[0, undefined]]))).toEqual([])
  })
})

describe('parseStagePlan', () => {
  it('returns the plan object, or null for anything else', () => {
    expect(parseStagePlan('{"name":"FilterExec"}')).toEqual({ name: 'FilterExec' })
    expect(parseStagePlan('Total rows: 41')).toBeNull()
    expect(parseStagePlan('{"name": ')).toBeNull()
    expect(parseStagePlan(null)).toBeNull()
    expect(parseStagePlan({ name: 'x' })).toBeNull()
  })
})
