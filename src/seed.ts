import type { Concept, Edge, Mastery, NodeRef, Workspace } from './model'

const intro = 'inference'
const basics = 'transformer'
const log = (id: string, question: string) => ({ id, question })
const concept = (
  id: string,
  title: string,
  summary: string,
  mastery: Mastery,
  data: Partial<Concept> = {},
): Concept => ({
  id,
  title,
  summary,
  mastery,
  notes: '',
  domain_tag: '推理优化',
  analogies: [],
  socratic_logs: [],
  source_canvas_ids: [intro],
  ...data,
})
const ref = (concept_id: string, x: number, y: number, draft = false): NodeRef => ({
  concept_id,
  x,
  y,
  status: draft ? 'draft' : 'synced',
})
const edge = (source: string, target: string, label: string): Edge => ({
  id: source + '-' + target,
  source,
  target,
  label,
  relation_type: 'prerequisite',
})
const nodes: Concept[] = [
  concept('ar', '自回归生成', '根据已有的上下文逐个预测下一个 Token，循环生成完整序列。', 'mastered', {
    analogies: [
      {
        id: 'a1',
        analogy: '像玩故事接龙，每次轮到你，都要根据前面讲过的内容续写一个词。',
        counterexample: '一次性填完所有空格，不依赖刚生成的词，就不是逐词自回归。',
      },
    ],
  }),
  concept('attention', '自注意力机制', '计算序列中各个 Token 之间的相关性，聚合上下文信息。', 'mastered', {
    domain_tag: '模型架构',
    source_canvas_ids: [intro, basics],
    socratic_logs: [log('q1', '如果每个 Token 只关注自己，模型还能利用前文的信息吗？')],
  }),
  concept('kv', 'KV Cache 机制', '缓存并复用历史键值对，避免重复计算，加快自回归推理。', 'vague', {
    analogies: [
      {
        id: 'a2',
        analogy:
          '就像做开卷考试时，把已经查过的知识点写在便签上。遇到新问题，直接翻看便签，就不用每次都从头翻书了。',
        counterexample: '便签越积越多，也会占满桌面。KV Cache 用显存换取了计算时间。',
      },
    ],
    socratic_logs: [log('q2', '为什么 KV Cache 只缓存 Key 和 Value，而不需要缓存 Query 呢？')],
  }),
  concept('mqa', '多查询注意力 MQA', '所有查询头共享同一组 Key 和 Value，降低显存占用。', 'weak', {
    analogies: [
      {
        id: 'a3',
        analogy: '像全班共用一本参考书，每个人可以带着不同的问题查找同一套材料。',
        counterexample: '如果每人各有一本不同的书，就更接近多头注意力。',
      },
    ],
  }),
  concept('gqa', '分组查询注意力 GQA', '将查询头分组，组内共享 Key 和 Value，平衡效率与效果。', 'unlearned'),
  concept('embed', '词嵌入', '把离散的 Token 映射到连续的向量空间。', 'vague', {
    domain_tag: '模型架构',
    source_canvas_ids: [basics],
  }),
  concept('mask', '因果掩码', '遮住序列中未来的位置，确保预测只依赖已经出现的内容。', 'weak', {
    domain_tag: '模型架构',
    source_canvas_ids: [basics],
  }),
]
const edges = [
  edge('ar', 'kv', '重复计算'),
  edge('attention', 'kv', '复用键值'),
  edge('kv', 'mqa', '减少缓存'),
  edge('kv', 'gqa', '分组共享'),
  {
    ...edge('mqa', 'gqa', '对比异同'),
    relation_type: 'compare' as const,
    comparison_note:
      '| 维度 | MQA | GQA |\n| --- | --- | --- |\n| KV 头数 | 1 | 每组 1 个 |\n| 缓存占用 | 最低 | 取决于分组数 |\n| 灵活性 | 全部共享 | 分组共享 |\n\n当 GQA 只有一组时，就等价于 MQA。',
  },
  edge('embed', 'attention', '提供输入'),
  edge('attention', 'mask', '限制可见位置'),
  { ...edge('mask', 'ar', '保证因果性'), relation_type: 'cross' as const },
]
export const example: Workspace = {
  global_concepts: nodes,
  global_edges: edges,
  brain_positions: {},
  canvases: [
    {
      canvas_id: intro,
      title: '大模型推理优化',
      created_at: '2026-12-12T08:00:00Z',
      node_refs: [
        ref('ar', 0, 0),
        ref('attention', 0, 316),
        ref('kv', 360, 158),
        ref('mqa', 720, 0, true),
        ref('gqa', 720, 316, true),
      ],
      edge_ids: edges.slice(0, 5).map((e) => e.id),
    },
    {
      canvas_id: basics,
      title: 'Transformer 基础',
      created_at: '2026-12-11T08:00:00Z',
      node_refs: [ref('embed', 0, 0), ref('attention', 340, 0), ref('mask', 680, 0)],
      edge_ids: edges.slice(5, 7).map((e) => e.id),
    },
  ],
}
