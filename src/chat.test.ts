import { describe, it, expect } from 'vitest'
import { appendMessages, attachExcerpt, crystallize, prepareExcerpt } from './chat'
import { parseWorkspace, unlink, type ChatMessage, type IncrementalGraph, type Workspace } from './model'
import { example } from './seed'

const canvasId = 'inference'
function turn(
  id: string,
  role: ChatMessage['role'],
  content: string,
  referenced_node_ids: string[] = [],
): ChatMessage {
  return { id, role, content, referenced_node_ids, created_at: '2026-12-13T08:00:00Z', crystallized_refs: [] }
}
const transcript = [
  turn('q1', 'user', '什么是分页注意力？', ['kv']),
  turn('a1', 'assistant', '先了解缓存。分页注意力按固定大小的块管理键和值。最后回收块。'),
  turn('q2', 'user', '其他问题。'),
  turn('a2', 'assistant', '量化用低精度数字近似表示参数。'),
]
const batch = { messageIds: ['a2', 'q2', 'q1', 'a1'], batch: true }
const single = { messageIds: ['a1'] }
const excerpt = '分页注意力按固定大小的块管理键和值。'
const selection = { ...single, excerpt }
const node = (id: string, title: string, summary: string) => ({ id, title, summary, domain_tag: '推理' })
const paging = node('p', '分页注意力', '按固定大小的块管理键和值')
const quantization = node('q', '量化', '用低精度数字近似表示参数')
function delta({ nodes = [], reused_nodes = [], edges = [] }: Partial<IncrementalGraph>): IncrementalGraph {
  return {
    title: '摘录',
    nodes,
    reused_nodes,
    edges,
    stats: {
      added_nodes: nodes.length,
      reused_nodes: reused_nodes.length,
      added_edges: edges.length,
      pruned_edges: 0,
    },
  }
}
function sample() {
  return appendMessages(structuredClone(example), canvasId, transcript)
}
function markers(ws: Workspace, id: string) {
  return ws.canvases[0].chat_messages!.find((m) => m.id === id)!.crystallized_refs.map((r) => r.node_id)
}

describe('completed turns', () => {
  it('saves turns in order on one canvas, with independent copies of input records', () => {
    const items = structuredClone(transcript)
    const ws = appendMessages(example, canvasId, items)
    items[0].referenced_node_ids.push('ar')
    expect(ws.canvases[0].chat_messages).toEqual(transcript)
    expect(ws.canvases[1]).toBe(example.canvases[1])
    expect(example.canvases[0].chat_messages).toBeUndefined()
    expect(parseWorkspace(JSON.stringify(ws))).toEqual(ws)
    expect(appendMessages(ws, canvasId, [])).toBe(ws)
  })

  it('blocks malformed messages, duplicates and foreign references before changing any state', () => {
    const ws = sample()
    const ok = turn('new', 'assistant', '测试内容')
    for (const invalid of [
      { id: 'q1' },
      { id: '__proto__' },
      { role: 'system' },
      { content: ' ' },
      { created_at: 'bad' },
      { referenced_node_ids: ['mask'] },
      { crystallized_refs: [{ node_id: 'embed', node_title: '外部卡片' }] },
    ]) {
      expect(() => appendMessages(ws, canvasId, [{ ...ok, ...invalid } as ChatMessage])).toThrow()
    }
    expect(() => appendMessages(ws, canvasId, [ok, ok])).toThrow()
    expect(() => appendMessages(ws, 'gone', [ok])).toThrow()
    expect(ws.canvases[0].chat_messages).toEqual(transcript)
  })
})

describe('selection and context', () => {
  it('keeps an excerpt separate from brief nearby context, including rendered Markdown selections', () => {
    expect(prepareExcerpt(transcript, selection)).toEqual({
      text: excerpt,
      context: '先了解缓存。\n…\n最后回收块。',
    })
    const markdown = turn('a1', 'assistant', '请参考 **量化** 数字表示的例子。')
    const data = prepareExcerpt([markdown], { ...single, excerpt: '量化 数字表示' })
    expect(data.text).toBe('量化 数字表示')
    expect(data.context).toContain('请参考')
    const long = turn('a1', 'assistant', '甲'.repeat(5000) + excerpt + '乙'.repeat(5000))
    expect(prepareExcerpt([long], selection).context.length).toBeLessThanOrEqual(4000)
  })
  it('uses only the previous question for a whole reply and only the selected turns for batches', () => {
    expect(prepareExcerpt(transcript, single)).toEqual({
      text: transcript[1].content,
      context: transcript[0].content,
    })
    expect(prepareExcerpt(transcript, { messageIds: ['a2', 'q1', 'q1'], batch: true })).toEqual({
      text: '用户：什么是分页注意力？\n\n助手：量化用低精度数字近似表示参数。',
      context: '',
    })
    expect(prepareExcerpt(transcript, { messageIds: ['q2'], batch: true }).text).toBe('用户：其他问题。')
  })
  it('rejects mixed excerpts, stale IDs, standalone user selections, empty and oversized text', () => {
    for (const value of [
      { messageIds: [] },
      { messageIds: ['q1'] },
      { messageIds: ['a1', 'missing'] },
      { ...batch, excerpt },
      { ...single, excerpt: '   ' },
    ]) {
      expect(() => prepareExcerpt(transcript, value)).toThrow()
    }
    expect(() => prepareExcerpt([turn('a1', 'assistant', '字'.repeat(100001))], single)).toThrow()
  })
})

describe('links between conversations and concepts', () => {
  it('commits drafts, edges, supplementary notes and bidirectional markers together without touching origins', () => {
    const ws = sample()
    const old = ws.global_concepts.find((c) => c.id === 'kv')!
    old.source_chat_ref = { canvas_id: canvasId, message_id: 'a2', excerpt: '之前的内容' }
    const before = structuredClone(ws)
    const graph = delta({
      nodes: [paging],
      edges: [{ source: 'ar', target: 'p', priority: 'core', label: '支持', relation_type: 'causal' }],
      reused_nodes: [{ id: 'kv', supplementary_note: '新笔记' }],
    })
    const result = crystallize(ws, canvasId, selection, graph)
    const next = result.workspace
    const added = next.global_concepts.at(-1)!
    expect(ws).toEqual(before)
    expect(result.anchorIds).toEqual(['ar'])
    expect(result.edgeIds).toHaveLength(1)
    expect(next.canvases[0].node_refs.at(-1)).toMatchObject({ concept_id: added.id, status: 'draft' })
    expect(added.source_chat_ref).toEqual({ canvas_id: canvasId, message_id: 'a1', excerpt })
    expect(markers(next, 'a1')).toEqual([added.id, 'kv'])
    expect(markers(next, 'q1')).toEqual([])
    expect(next.global_concepts.find((c) => c.id === 'kv')).toMatchObject({
      source_chat_ref: old.source_chat_ref,
      notes: '新笔记',
    })
    expect(next.canvases[1]).toBe(ws.canvases[1])
    expect(parseWorkspace(JSON.stringify(next))).toEqual(next)
  })
  it('attributes a batch by content, including all contributing selected turns and no unrelated ones', () => {
    const {
      addedIds: [p, q],
      workspace: next,
    } = crystallize(sample(), canvasId, batch, delta({ nodes: [paging, quantization] }))
    expect(markers(next, 'q1')).toEqual([p])
    expect(markers(next, 'a1')).toEqual([p])
    expect(markers(next, 'q2')).toEqual([])
    expect(markers(next, 'a2')).toEqual([q])
    expect(next.global_concepts.find((c) => c.id === p)?.source_chat_ref?.message_id).toBe('a1')
    expect(next.global_concepts.find((c) => c.id === q)?.source_chat_ref?.message_id).toBe('a2')
  })
  it('records reuse even without edits and ignores a repeated operation', () => {
    const graph = delta({ reused_nodes: [{ id: 'kv' }] })
    const ws = sample()
    const next = crystallize(ws, canvasId, single, graph).workspace
    expect(markers(next, 'a1')).toEqual(['kv'])
    expect(next.global_concepts).toBe(ws.global_concepts)
    expect(crystallize(next, canvasId, single, graph).workspace).toBe(next)
    expect(crystallize(next, canvasId, single, delta({})).workspace).toBe(next)
  })
  it('appends an excerpt to notes once, without creating a card or changing prior provenance', () => {
    const ws = sample()
    const known = ws.global_concepts.find((c) => c.id === 'kv')!
    known.notes = '旧笔记'
    const next = attachExcerpt(ws, canvasId, 'a1', 'kv', excerpt)
    expect(next.global_concepts.find((c) => c.id === 'kv')).toEqual({
      ...known,
      notes: '旧笔记\n\n' + excerpt,
    })
    expect(markers(next, 'a1')).toEqual(['kv'])
    expect(attachExcerpt(next, canvasId, 'a1', 'kv', excerpt)).toBe(next)
    expect(next.canvases[0].node_refs).toBe(ws.canvases[0].node_refs)
    expect(next.global_edges).toBe(ws.global_edges)
    expect(ws.canvases[0].chat_messages).toEqual(transcript)
  })
  it('keeps historical references readable while rejecting missing targets and cross-canvas writes', () => {
    const linked = attachExcerpt(sample(), canvasId, 'a1', 'kv', excerpt)
    const ws = unlink(linked, canvasId, ['kv'])
    expect(markers(ws, 'a1')).toEqual(['kv'])
    expect(parseWorkspace(JSON.stringify(ws))).toEqual(ws)
    for (const id of ['kv', 'mask', 'missing'])
      expect(() => attachExcerpt(ws, canvasId, 'a1', id, excerpt)).toThrow()
    expect(() => attachExcerpt(ws, canvasId, 'q1', 'ar', excerpt)).toThrow()
    expect(() => crystallize(ws, 'transformer', single, delta({ nodes: [paging] }))).toThrow()
    expect(() => crystallize(ws, canvasId, single, delta({ reused_nodes: [{ id: 'kv' }] }))).toThrow()
    expect(() =>
      crystallize(
        ws,
        canvasId,
        single,
        delta({ nodes: Array.from({ length: 5 }, (_, i) => node('n' + i, '概念' + i, '说明')) }),
      ),
    ).toThrow()
  })
})
