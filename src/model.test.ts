import { describe, expect, it } from 'vitest'
import { brainLayout, layout } from './layout'
import {
  addGraph,
  brainIds,
  consolidate,
  deleteFromBrain,
  deriveCanvas,
  parseWorkspace,
  removeCanvas,
  toMarkdown,
  unlink,
  type Graph,
  type Workspace,
} from './model'
import { example } from './seed'

const graph: Graph = {
  title: '新材料',
  nodes: [
    { id: 'kv', title: 'KV 缓存', summary: '在解码时缓存键值对。', domain_tag: '推理' },
    { id: 'second', title: '分页管理', summary: '将缓存分页。', domain_tag: '推理' },
  ],
  edges: [{ source: 'kv', target: 'second', label: '管理' }],
}

function roundTrip(ws: Workspace) {
  expect(parseWorkspace(JSON.stringify(ws))).toEqual(ws)
}

describe('working canvases and brain membership', () => {
  it('maps repeated IDs to separate drafts without modifying the existing workspace', () => {
    const initial = structuredClone(example)
    const ws = addGraph(addGraph(example, graph), graph)
    expect(example).toEqual(initial)
    const a = ws.canvases.at(-2)!
    const b = ws.canvases.at(-1)!
    expect(a.node_refs[0].concept_id).not.toBe('kv')
    expect(a.node_refs[0].concept_id).not.toBe(b.node_refs[0].concept_id)
    expect(a.node_refs[0].status).toBe('draft')
    expect(a.node_refs[0].x).toBeLessThan(a.node_refs[1].x)
    expect(brainIds(ws)).toEqual(brainIds(example))
    roundTrip(ws)
  })

  it('keeps shared and orphaned synced entities and relationships when unlinking', () => {
    const brain = brainIds(example)
    const ws = unlink(example, 'inference', ['ar', 'attention', 'gqa'])
    expect(ws.canvases[0].edge_ids).toEqual(['kv-mqa'])
    expect(ws.canvases[1]).toEqual(example.canvases[1])
    expect(ws.global_edges.some((e) => e.id === 'ar-kv')).toBe(true)
    expect(ws.global_concepts.some((c) => c.id === 'gqa')).toBe(false)
    expect(brainIds(ws)).toEqual(brain)
    const empty = removeCanvas(removeCanvas(ws, 'inference'), 'transformer')
    expect(empty.canvases).toEqual([])
    expect(brainIds(empty)).toEqual(brain)
    expect(empty.global_concepts.every((c) => !c.source_canvas_ids.length)).toBe(true)
    roundTrip(empty)
  })

  it('only clears original message links for the deleted canvas', () => {
    const ws = structuredClone(example)
    const origin = { canvas_id: 'inference', message_id: 'answer', excerpt: '原话' }
    ws.global_concepts[0].source_chat_ref = origin
    ws.global_concepts[1].source_chat_ref = { ...origin, canvas_id: 'transformer' }
    const next = removeCanvas(ws, 'inference')
    expect(next.global_concepts[0].source_chat_ref).toBeNull()
    expect(next.global_concepts[1].source_chat_ref).toEqual(ws.global_concepts[1].source_chat_ref)
    expect(ws.global_concepts[0].source_chat_ref).toEqual(origin)
  })

  it('permanently deletes concepts from the brain along with all canvas refs, edges and positions', () => {
    const withPos = { ...example, brain_positions: { attention: { x: 100, y: 200 }, kv: { x: 300, y: 0 } } }
    const next = deleteFromBrain(withPos, ['attention'])
    expect(next.global_concepts.some((c) => c.id === 'attention')).toBe(false)
    expect(brainIds(next)).not.toContain('attention')
    expect(next.brain_positions).toEqual({ kv: { x: 300, y: 0 } })
    expect(next.global_edges.some((e) => e.source === 'attention' || e.target === 'attention')).toBe(false)
    expect(next.canvases.every((c) => !c.node_refs.some((r) => r.concept_id === 'attention'))).toBe(true)
    expect(next.canvases[0].edge_ids).not.toContain('attention-kv')
    expect(next.canvases[1].edge_ids).toEqual([])
    roundTrip(next)
  })

  it('makes a review canvas of synced references with only their internal edges', () => {
    const ws = deriveCanvas(example, ['mask', 'ar', 'ar', 'mqa', 'unknown'], '重点复习')
    const sprint = ws.canvases.at(-1)!
    expect(sprint.node_refs.map((r) => r.concept_id)).toEqual(['mask', 'ar'])
    expect(sprint.edge_ids).toEqual(['mask-ar'])
    expect(sprint.node_refs.every((r) => r.status === 'synced')).toBe(true)
    expect(ws.global_concepts.length).toBe(example.global_concepts.length)
    expect(ws.global_concepts.find((c) => c.id === 'ar')!.source_canvas_ids).toContain(sprint.canvas_id)
    expect(() => deriveCanvas(ws, ['mqa'], '')).toThrow()
    roundTrip(ws)
  })
})

describe('consolidation', () => {
  it('keeps core priority when a secondary draft link collapses into a legacy edge', () => {
    const before = structuredClone(example)
    const original = before.global_edges.find((e) => e.id === 'ar-kv')!
    const draft = { ...original, id: 'ar-mqa', target: 'mqa', priority: 'secondary' as const }
    before.global_edges.unshift(draft)
    before.canvases[0].edge_ids.unshift(draft.id)
    const merged = consolidate(before, 'inference', {
      merge_proposals: [{ source: 'mqa', target: 'kv', reason: '测试' }],
      cross_links: [],
      domain_proposals: [{ concept_id: 'kv', domain_tag: '不应覆盖', reason: '过期建议' }],
    })
    const matching = merged.global_edges.filter((e) => e.source === 'ar' && e.target === 'kv')
    expect(matching).toHaveLength(1)
    expect(matching[0].priority).toBe('core')
    expect(merged.global_concepts.find((c) => c.id === 'kv')!.domain_tag).toBe('推理优化')
    expect(draft.priority).toBe('secondary')
    roundTrip(merged)
  })

  it('promotes unchecked drafts without creating any new links', () => {
    const ws = consolidate(example, 'inference', { merge_proposals: [], cross_links: [] })
    expect(ws.global_edges).toEqual(example.global_edges)
    expect(ws.canvases[0].node_refs.every((r) => r.status === 'synced')).toBe(true)
    expect(brainIds(ws)).toContain('gqa')
    expect(brainIds(example)).not.toContain('gqa')
    roundTrip(ws)
  })

  it('merges histories, redirects links, preserves global mastery and prevents self-links', () => {
    const before = addGraph(example, graph)
    const draft = before.canvases.at(-1)!
    const [source, extra] = draft.node_refs.map((r) => r.concept_id)
    const incoming = before.global_concepts.find((c) => c.id === source)!
    incoming.mastery = 'weak'
    incoming.notes = '新笔记'
    incoming.analogies = [{ id: 'a2', analogy: '新的类比', counterexample: '反例' }]
    incoming.socratic_logs = [{ id: 'q2', question: '新问题' }]
    const ws = consolidate(before, draft.canvas_id, {
      merge_proposals: [{ source, target: 'kv', reason: '同义' }],
      cross_links: [
        { source, target: 'kv', label: '自环' },
        { source, target: 'ar', label: '推理' },
        { source: extra, target: 'missing', label: '无效' },
      ],
    })
    expect(before.global_concepts.length - ws.global_concepts.length).toBe(1)
    const combined = ws.global_concepts.find((c) => c.id === 'kv')!
    expect(combined.analogies).toHaveLength(2)
    expect(combined.socratic_logs).toHaveLength(2)
    expect(combined.notes).toContain(incoming.summary)
    expect(combined.notes).toContain('新笔记')
    expect(combined.mastery).toBe('vague')
    expect(combined.source_canvas_ids).toContain(draft.canvas_id)
    expect(ws.canvases.at(-1)!.node_refs[0].concept_id).toBe('kv')
    expect(ws.global_edges.at(-2)).toMatchObject({ source: 'kv', target: extra })
    expect(ws.global_edges.at(-1)).toMatchObject({ source: 'kv', target: 'ar', relation_type: 'cross' })
    expect(brainIds(ws)).toContain(extra)
    roundTrip(ws)
  })

  it('collapses duplicate references while retaining the original comparison note', () => {
    const ws = consolidate(example, 'inference', {
      merge_proposals: ['mqa', 'gqa'].map((source) => ({ source, target: 'kv', reason: '合并' })),
      cross_links: [],
    })
    expect(ws.canvases[0].node_refs).toHaveLength(3)
    expect(ws.global_concepts.find((c) => c.id === 'kv')!.notes).toContain('| 维度 |')
    roundTrip(ws)
  })

  it('deduplicates chat references and crystallized links when merged drafts collapse into one target', () => {
    const before = structuredClone(example)
    before.canvases[0].chat_messages = [
      {
        id: 'm1',
        role: 'user',
        content: '对比 MQA、GQA 和 KV Cache',
        created_at: '2026-12-13T09:00:00Z',
        referenced_node_ids: ['mqa', 'kv', 'gqa'],
        crystallized_refs: [
          { node_id: 'mqa', node_title: '多查询注意力 MQA', excerpt: 'a' },
          { node_id: 'gqa', node_title: '分组查询注意力 GQA', excerpt: 'b' },
          { node_id: 'kv', node_title: 'KV Cache 机制', excerpt: 'c' },
        ],
      },
    ]
    const ws = consolidate(before, 'inference', {
      merge_proposals: ['mqa', 'gqa'].map((source) => ({ source, target: 'kv', reason: '合并' })),
      cross_links: [],
    })
    const message = ws.canvases[0].chat_messages![0]
    expect(message.referenced_node_ids).toEqual(['kv'])
    expect(message.crystallized_refs.map((r) => r.node_id)).toEqual(['kv'])
    roundTrip(ws)
  })

  it('applies approved domain classification proposals to unmerged drafts without touching merged targets', () => {
    const before = addGraph(example, graph)
    const draft = before.canvases.at(-1)!
    const [source, extra] = draft.node_refs.map((r) => r.concept_id)
    const ws = consolidate(before, draft.canvas_id, {
      merge_proposals: [{ source, target: 'kv', reason: '同义' }],
      cross_links: [],
      domain_proposals: [
        { concept_id: source, domain_tag: '错误领域', reason: '已合并应忽略' },
        { concept_id: extra, domain_tag: '推理优化', reason: '归入已有领域' },
      ],
    })
    expect(ws.global_concepts.find((c) => c.id === 'kv')!.domain_tag).toBe('推理优化')
    expect(ws.global_concepts.find((c) => c.id === extra)!.domain_tag).toBe('推理优化')
    roundTrip(ws)
  })
})

describe('backup and study notes', () => {
  it('round trips bundled data and fills optional defaults', () => {
    roundTrip(example)
    const old = JSON.parse(JSON.stringify(example))
    delete old.brain_positions
    delete old.global_concepts[0].notes
    expect(parseWorkspace(JSON.stringify(old))).toEqual(example)
  })

  it('rejects duplicate identities, missing references, malformed records and unsafe keys', () => {
    const invalid = [
      '{',
      '{}',
      'null',
      JSON.stringify({ ...example, canvases: [...example.canvases, ...example.canvases] }),
      JSON.stringify({ ...example, global_edges: [] }),
      JSON.stringify({ ...example, global_concepts: [] }),
      JSON.stringify(example).replace('"mastered"', '"bad"'),
      JSON.stringify(example).replace('"x":0', '"x":1e999'),
      JSON.stringify(example).replaceAll('"kv"', '"__proto__"'),
    ]
    for (const input of invalid) expect(() => parseWorkspace(input)).toThrow()
  })

  it('exports scoped notes, definitions and comparison tables without leaking drafts to the brain', () => {
    const canvas = toMarkdown(example, 'inference')
    expect(canvas).toContain('# 大模型推理优化')
    expect(canvas).toContain('为什么 KV Cache')
    expect(canvas).toContain('| 维度 | MQA | GQA |')
    expect(canvas).not.toContain('## 因果掩码')
    const brain = toMarkdown(example)
    expect(brain).toContain('## 因果掩码')
    expect(brain).toContain('跨画布 · 保证因果性')
    expect(brain).not.toContain('## 多查询注意力 MQA')
  })
})

it('partitions by domain without pulling in hidden endpoints or losing disconnected nodes', () => {
  const coordinates = layout(['ar', 'kv', 'mask'], example.global_edges, { ar: 'A', kv: 'A', mask: 'B' })
  expect(Object.keys(coordinates)).toHaveLength(3)
  expect(coordinates.kv.x - coordinates.ar.x).toBeGreaterThan(252)
  expect(coordinates.mask.y - coordinates.kv.y).toBeGreaterThan(154)
  expect(layout([], [])).toEqual({})
})

it('respects manual positions and avoids overlapping newly admitted cards', () => {
  const saved = { ar: { x: 384, y: 0 } }
  const result = brainLayout(['ar', 'kv'], example.global_edges, { ar: 'A', kv: 'A' }, saved)
  expect(result.ar).toEqual(saved.ar)
  expect(result.kv.x - result.ar.x).toBeGreaterThan(252)
  expect(saved).toEqual({ ar: { x: 384, y: 0 } })
})
