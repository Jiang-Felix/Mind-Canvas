import { describe, expect, it } from 'vitest'
import { layout } from './layout'
import {
  addGraph,
  appendGraph,
  brainIds,
  mergeWorkspaces,
  parseWorkspace,
  type IncrementalGraph,
  type NodeRef,
  type Workspace,
} from './model'
import { example } from './seed'

type Link = IncrementalGraph['edges'][number]
const card = (id: string, title: string) => ({ id, title, summary: title + '的定义', domain_tag: '推理优化' })
function link(source: string, target: string, relation_type: Link['relation_type'] = 'prerequisite'): Link {
  return { source, target, relation_type, label: '依赖', priority: 'core' }
}
function delta({ nodes = [], edges = [], reused_nodes = [] }: Partial<IncrementalGraph>): IncrementalGraph {
  return {
    title: '补充资料',
    nodes,
    edges,
    reused_nodes,
    stats: {
      added_nodes: nodes.length,
      added_edges: edges.length,
      reused_nodes: reused_nodes.length,
      pruned_edges: 0,
    },
  }
}
const center = (refs: NodeRef[]) => {
  const ys = refs.map((r) => r.y)
  return (Math.max(...ys) + Math.min(...ys) + 154) / 2
}

describe('appendGraph', () => {
  it('appends an independent draft subgraph to the right of a manually positioned canvas', () => {
    const ws = structuredClone(example)
    const previous = ws.canvases[0].node_refs
    previous[0].x = 1401.25
    previous[2].y = -673.75
    ws.brain_positions.ar = { x: 8112, y: 803 }
    const before = structuredClone(ws)
    const graph = delta({
      // embed is an existing ID in a different canvas. The new card needs its own ID.
      nodes: [card('embed', '分页注意力'), card('p', '分页管理'), card('q', '页表')],
      reused_nodes: [{ id: 'kv' }],
      edges: [
        link('kv', 'embed'),
        link('embed', 'p', 'causal'),
        link('embed', 'q', 'evolution'),
        { ...link('q', 'mqa', 'contrast'), priority: 'secondary' },
      ],
    })
    const { workspace: next, addedIds, reusedIds, edgeIds, anchorIds } = appendGraph(ws, 'inference', graph)
    const current = next.canvases[0]
    const added = current.node_refs.slice(previous.length)
    expect(ws).toEqual(before)
    expect(next.canvases).toHaveLength(2)
    expect(next.canvases[1]).toBe(ws.canvases[1])
    expect(current.title).toBe(ws.canvases[0].title)
    expect(current.node_refs.slice(0, previous.length)).toEqual(previous)
    expect(current.edge_ids).toEqual([...ws.canvases[0].edge_ids, ...edgeIds])
    expect(next.brain_positions).toBe(ws.brain_positions)
    expect(brainIds(next)).toEqual(brainIds(ws))
    expect(added.map((n) => n.concept_id)).toEqual(addedIds)
    expect(added.every((n) => n.status === 'draft')).toBe(true)
    expect(Math.min(...added.map((n) => n.x))).toBe(1401.25 + 252 + 320)
    expect(center(added)).toBe(center(previous))
    expect(added[0].x).toBeLessThan(added[1].x)
    expect(Math.abs(added[1].y - added[2].y)).toBeGreaterThanOrEqual(154)
    expect(reusedIds).toEqual(['kv'])
    expect(anchorIds).toEqual(['kv', 'mqa'])
    expect(new Set(addedIds)).toHaveLength(3)
    expect(addedIds).not.toContain('embed')
    expect(
      next.global_concepts
        .slice(-3)
        .every((c) => c.mastery === 'unlearned' && c.source_canvas_ids[0] === 'inference'),
    ).toBe(true)
    const links = next.global_edges.slice(-4)
    expect(links.map((e) => e.id)).toEqual(edgeIds)
    expect(links[0]).toMatchObject({ source: 'kv', target: addedIds[0] })
    expect(links[2]).toMatchObject({ source: addedIds[0], target: addedIds[2], relation_type: 'evolution' })
    expect(links[3]).toMatchObject({
      source: addedIds[2],
      target: 'mqa',
      priority: 'secondary',
      relation_type: 'contrast',
    })
    expect(parseWorkspace(JSON.stringify(next))).toEqual(next)
  })

  it('supports successive batches with the same temporary IDs, including an empty target', () => {
    const ws = addGraph(example, { title: '空画布', nodes: [], edges: [] })
    const canvasId = ws.canvases.at(-1)!.canvas_id
    const first = appendGraph(ws, canvasId, delta({ nodes: [card('tmp', '开篇')] }))
    const second = appendGraph(
      first.workspace,
      canvasId,
      delta({ nodes: [card('tmp', '续篇')], edges: [link(first.addedIds[0], 'tmp')] }),
    )
    const [a, b] = second.workspace.canvases.at(-1)!.node_refs
    expect(a).toMatchObject({ x: 0, y: 0 })
    expect(b.x - a.x).toBe(252 + 320)
    expect(first.addedIds[0]).not.toBe(second.addedIds[0])
    expect(second.anchorIds).toEqual(first.addedIds)
    expect(second.workspace.canvases.at(-1)!.edge_ids).toEqual(second.edgeIds)
  })

  it('preserves notes, mastery and histories and treats repeated additions as a no-op', () => {
    const ws = structuredClone(example)
    const previous = ws.global_concepts.find((n) => n.id === 'kv')!
    previous.notes = '手写笔记'
    const graph = delta({ reused_nodes: [{ id: 'kv', supplementary_note: ' 补充笔记 ' }, { id: 'mqa' }] })
    const first = appendGraph(ws, 'inference', graph)
    const next = first.workspace
    expect(next.global_concepts.find((n) => n.id === 'kv')).toEqual({
      ...previous,
      notes: '手写笔记\n\n补充笔记',
    })
    expect(previous.notes).toBe('手写笔记')
    expect(next.canvases).toBe(ws.canvases)
    expect(first.reusedIds).toEqual(['kv', 'mqa'])
    expect(first.edgeIds).toEqual([])
    expect(appendGraph(next, 'inference', graph).workspace).toBe(next)
    expect(appendGraph(next, 'inference', delta({ reused_nodes: [{ id: 'kv' }] })).workspace).toBe(next)
  })

  it('accepts old-to-old edges and skips repeat relations, including reversed legacy comparisons', () => {
    const graph = delta({
      edges: [link('gqa', 'mqa', 'contrast'), link('ar', 'kv'), link('ar', 'mqa', 'causal')],
    })
    const result = appendGraph(example, 'inference', graph)
    expect(result.edgeIds).toHaveLength(1)
    expect(result.anchorIds).toEqual(['ar', 'mqa'])
    expect(result.workspace.global_edges.at(-1)).toMatchObject(link('ar', 'mqa', 'causal'))
    expect(appendGraph(result.workspace, 'inference', graph).workspace).toBe(result.workspace)
  })

  it('rejects stale API output, conflicting aliases, foreign references and invalid edges atomically', () => {
    const ws = structuredClone(example)
    const invalid = [
      { title: '旧接口', nodes: [], edges: [] },
      { ...delta({}), stats: undefined },
      { ...delta({}), reused_nodes: undefined },
      { ...delta({}), nodes: [card('x', '计数错误')] },
      delta({ nodes: [card('x', '第一'), card('x', '第二')] }),
      delta({ nodes: [card('kv', '概念冲突')] }),
      delta({ nodes: [card('x', 'KV Cache 机制')] }),
      delta({ reused_nodes: [{ id: 'embed' }] }),
      delta({ reused_nodes: [{ id: 'ar' }, { id: 'ar' }] }),
      delta({ edges: [link('ar', 'ar')] }),
      delta({ edges: [link('kv', 'mask')], reused_nodes: [{ id: 'kv', supplementary_note: '不得写入' }] }),
      delta({ edges: [link('kv', 'missing')] }),
    ]
    for (const graph of invalid)
      expect(() => appendGraph(ws, 'inference', graph as IncrementalGraph)).toThrow()
    expect(() => appendGraph(ws, 'missing', delta({}))).toThrow()
    expect(ws).toEqual(example)
  })
})

it('ignores contrast edges for rank and keeps optional priority on create', () => {
  const ids = ['a', 'b']
  const edge = { ...link('b', 'a', 'contrast'), id: 'c' }
  expect(layout(ids, [edge])).toEqual(layout(ids, []))
  const next = addGraph(example, { title: '测试', nodes: [card('a', '甲'), card('b', '乙')], edges: [edge] })
  expect(next.global_edges.at(-1)).toMatchObject({ relation_type: 'contrast', priority: 'core' })
})

it('preserves legacy, chat and source metadata across append and JSON roundtrip', () => {
  const ws: Workspace = structuredClone(example)
  ws.canvases[0].chat_messages = [
    {
      id: 'answer',
      role: 'assistant',
      content: '解释',
      created_at: ws.canvases[0].created_at,
      referenced_node_ids: ['kv'],
      crystallized_refs: [{ node_id: 'ar', node_title: '自回归生成', excerpt: '解释' }],
    },
  ]
  ws.global_concepts[0].source_chat_ref = { canvas_id: 'inference', message_id: 'answer', excerpt: '解释' }
  const next = appendGraph(ws, 'inference', delta({ nodes: [card('x', '补充概念')] })).workspace
  const restored = parseWorkspace(JSON.stringify(next))
  expect(restored.canvases[0].chat_messages).toEqual(ws.canvases[0].chat_messages)
  expect(restored.global_concepts[0].source_chat_ref).toEqual(ws.global_concepts[0].source_chat_ref)
  expect(restored).toEqual(next)
  const normalized = structuredClone(example)
  for (const c of normalized.canvases) c.chat_messages = []
  for (const c of normalized.global_concepts) c.source_chat_ref = null
  expect(mergeWorkspaces(example, normalized)).toBe(example)

  const merged = mergeWorkspaces(example, ws)
  const copy = merged.canvases.find((c) => c.chat_messages?.length)!
  const source = merged.global_concepts.find((c) => c.source_chat_ref)!
  expect(source.source_chat_ref?.canvas_id).toBe(copy.canvas_id)
  expect(copy.chat_messages![0].crystallized_refs[0].node_id).toBe(source.id)
  expect(mergeWorkspaces(merged, ws) === merged).toBe(true)
})
