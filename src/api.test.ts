import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type Trace } from './api'
import type { Concept, Edge } from './model'

const trace: Trace = {
  agent_name: 'Analogy',
  latency_ms: 120,
  mode: 'local',
  input_summary: '自回归',
  reasoning_summary: '按顺序生成',
}
const index = { id: 'a', title: '自回归', summary: '根据已有内容预测下一个词。' }
const previous = { question: '用什么作为输入？', answer: '已生成的词', feedback: '正确' }
const concept: Concept = {
  ...index,
  domain_tag: '推理',
  mastery: 'vague',
  source_canvas_ids: ['course'],
  notes: '私人笔记',
  analogies: [{ id: 'z', analogy: '接龙', counterexample: '并行' }],
  socratic_logs: [{ id: 'q', ...previous, suggested_mastery: 'mastered' }],
}
const other = { ...concept, id: 'b', title: 'KV Cache' }
const mockFetch = vi.fn<typeof fetch>()

function respond(response: Response) {
  vi.stubGlobal('fetch', mockFetch.mockResolvedValueOnce(response))
}

function body() {
  return JSON.parse(String(mockFetch.mock.calls[0][1]?.body))
}

afterEach(() => {
  vi.unstubAllGlobals()
  mockFetch.mockReset()
})

describe('智能体请求', () => {
  it('读取服务模式并向拆解接口提交原文和标题', async () => {
    const health = { mode: 'local', status: 'ok', model: null, detail: '本地模式' }
    respond(Response.json(health))
    await expect(api.health()).resolves.toEqual(health)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/health')
    const graph = { title: '生成', nodes: [index], edges: [], trace }
    respond(Response.json(graph))
    await expect(api.decompose(index.summary, graph.title)).resolves.toEqual(graph)
    expect(mockFetch.mock.calls[1][0]).toBe('/api/agents/decompose')
    const options = mockFetch.mock.calls[1][1]
    expect(options?.method).toBe('POST')
    expect(JSON.parse(String(options?.body))).toEqual({ text: index.summary, title: graph.title })
  })

  it('只向知识融合传递轻量索引', async () => {
    respond(Response.json({ merge_proposals: [], cross_links: [], domain_proposals: [], trace }))
    await api.consolidate([concept], [other])
    expect(body()).toEqual({
      nodes: [{ ...index, domain_tag: concept.domain_tag }],
      brain_index: [{ ...index, id: other.id, title: other.title, domain_tag: other.domain_tag }],
    })
  })

  it('追加时仅发送当前概念和关系的轻量投影，并保留复用和剪枝结果', async () => {
    const link = { source: 'a', target: 'b', relation_type: 'compare' as const, label: '对照' }
    const result = {
      title: '新资料',
      nodes: [],
      edges: [],
      reused_nodes: [{ id: 'b', supplementary_note: '复用缓存' }],
      stats: { added_nodes: 0, reused_nodes: 1, added_edges: 0, pruned_edges: 1 },
      trace: { ...trace, pruned_edges: 1 },
    }
    respond(Response.json(result))
    const controller = new AbortController()
    await expect(
      api.append(
        '补充',
        [concept, other],
        [{ ...link, id: 'e', comparison_note: '私密笔记', priority: 'core' }],
        controller.signal,
      ),
    ).resolves.toEqual(result)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/agents/decompose')
    expect(mockFetch.mock.calls[0][1]?.signal).toBe(controller.signal)
    expect(body()).toEqual({
      text: '补充',
      mode: 'append',
      source_type: 'document',
      existing_graph: {
        nodes: [index, { id: other.id, title: other.title, summary: other.summary }],
        edges: [link],
      },
    })
  })

  it('旧服务忽略追加请求时，不把整张新图误当作增量', async () => {
    respond(Response.json({ title: '旧接口', nodes: [index], edges: [], trace }))
    await expect(api.append('材料', [concept], [])).rejects.toThrow('增量建图')
  })

  it('探索只提交最近 20 条正文、当前画布的轻量清单和显式引用', async () => {
    const messages = Array.from({ length: 23 }, (_, i) => ({
      id: String(i),
      content: '问题' + i,
      role: 'user' as const,
      crystallized_refs: [{ node_id: 'a', node_title: '旧标题' }],
    }))
    const message = { id: 'answer', role: 'assistant', content: '回答', created_at: new Date().toISOString() }
    const result = { message, trace }
    respond(Response.json(result))
    await expect(api.chat('c', messages, [concept], ['a'], vi.fn())).resolves.toEqual(result)
    expect(mockFetch.mock.calls[0][0]).toBe('/api/agents/chat?stream=true')
    expect(body()).toEqual({
      canvas_id: 'c',
      messages: messages.slice(-20).map(({ role, content }) => ({ role, content })),
      canvas_manifest: [index],
      referenced_node_ids: ['a'],
    })
  })

  it('将选段和相关上下文分开发送，支持在空图上提炼', async () => {
    respond(Response.json({ trace, stats: {}, reused_nodes: [] }))
    await api.append('求解重叠子问题', [], [], undefined, '如何理解动态规划？')
    expect(body()).toEqual({
      text: '求解重叠子问题',
      excerpt_context: '如何理解动态规划？',
      mode: 'append',
      source_type: 'chat_excerpt',
      existing_graph: { nodes: [], edges: [] },
    })
  })

  it('拒绝空的助手回复', async () => {
    respond(Response.json({ message: { role: 'assistant', content: ' ' }, trace }))
    await expect(api.chat('c', [{ role: 'user', content: '继续' }], [], [], vi.fn())).rejects.toThrow(
      '完整的探索回复',
    )
  })

  it('向诊断传递问答历史和本次回答，剔除笔记和建议状态', async () => {
    respond(Response.json({ feedback: '需复习', suggested_mastery: 'weak', trace }))
    await api.evaluate(concept, '为什么？', '不知道')
    expect(body()).toEqual({
      concept: index,
      history: [previous],
      question: '为什么？',
      answer: '不知道',
    })
  })

  it('只向规划传递概念、掌握度和依赖关系', async () => {
    const link = { source: 'a', target: 'b', label: '用于' }
    const edge: Edge = { ...link, id: 'e', relation_type: 'prerequisite', comparison_note: '笔记' }
    respond(Response.json({ steps: [], trace }))
    await api.plan(
      [concept, other],
      [edge, { ...edge, id: 'c', relation_type: 'compare' }, { ...edge, id: 'x', relation_type: 'cross' }],
    )
    expect(body().nodes[0]).toEqual({ ...index, mastery: concept.mastery })
    expect(body().edges).toEqual([link])
  })

  it('规划包含新增的有向关系并排除对照关系', async () => {
    const edge = { id: 'e', source: 'a', target: 'b', label: '引出' }
    respond(Response.json({ steps: [], trace }))
    await api.plan(
      [concept, other],
      [
        { ...edge, relation_type: 'contrast' },
        { ...edge, relation_type: 'evolution' },
        { ...edge, relation_type: 'causal', label: '导致' },
      ],
    )
    expect(body().edges.map((e: Edge) => e.label)).toEqual(['引出', '导致'])
  })

  it('保留请求取消信号与 AbortError，供界面区分主动停止和连接异常', async () => {
    const controller = new AbortController()
    controller.abort()
    vi.stubGlobal('fetch', mockFetch.mockRejectedValueOnce(controller.signal.reason))
    await expect(api.decompose('测试', '', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(mockFetch.mock.calls[0][1]?.signal).toBe(controller.signal)
  })

  it('向用户呈现后端错误，拒绝代理服务器返回的 HTML', async () => {
    respond(Response.json({ detail: '模型配置错误' }, { status: 502 }))
    await expect(api.ask(concept)).rejects.toThrow('模型配置错误')
    respond(new Response('<!doctype html>'))
    await expect(api.health()).rejects.toThrow(/服务/)
  })
})

describe('流式响应', () => {
  it('重试时清空错误预览，即使事件在同一个网络分片中', async () => {
    const result = { analogy: '接龙', counterexample: '并行', trace }
    const messages = [{ delta: '错误' }, { reset: true }, { delta: '接龙' }, { result }]
    respond(
      new Response(messages.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    )
    const deltas: string[] = []
    await api.analogy(concept, (delta) => deltas.push(delta))
    expect(deltas).toEqual(['错误', '', '接龙'])
  })

  it('主动停止后不再应用剩余的流式内容', async () => {
    const controller = new AbortController()
    const onDelta = vi.fn(() => controller.abort())
    respond(
      new Response('data: {"delta":"一"}\n\ndata: {"delta":"二"}\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    )
    await expect(api.analogy(concept, onDelta, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(onDelta).toHaveBeenCalledTimes(1)
  })

  it('完整解码被拆分的汉字，兼容 CRLF 与心跳注释，最终返回结构化结果', async () => {
    const result = { analogy: '接龙', counterexample: '并行', trace }
    const bytes = new TextEncoder().encode(
      [
        ': heartbeat\r\n\r\n',
        'data: {"delta":"接"}\r\n\r\n',
        'data: {"delta":"龙"}\n\n',
        'data: ' + JSON.stringify({ result }) + '\n\n',
      ].join(''),
    )
    respond(
      new Response(
        new ReadableStream<Uint8Array>({
          start(stream) {
            for (const byte of bytes) stream.enqueue(Uint8Array.of(byte))
            stream.close()
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
      ),
    )
    const deltas: string[] = []
    await expect(api.analogy(concept, (delta) => deltas.push(delta))).resolves.toEqual(result)
    expect(deltas).toEqual(['接', '龙'])
    expect(mockFetch.mock.calls[0][0]).toBe('/api/agents/analogy?stream=true')
    expect(body()).toEqual({ concept: index })
  })

  it('双节点因果请求携带意图，兼容普通 JSON 响应', async () => {
    const result = { label: '推导因果', comparison_note: '已有计算可复用', trace }
    respond(Response.json(result))
    await expect(api.compare(concept, other, 'cause', vi.fn())).resolves.toEqual(result)
    expect(body()).toEqual({
      concept: index,
      other: { ...index, id: other.id, title: other.title },
      intent: 'cause',
    })
  })

  it('模型报错或提前断流时，拒绝把部分文本当作最终结果', async () => {
    const headers = { 'Content-Type': 'text/event-stream' }
    respond(new Response('data: {"error":"模型超时"}\n\n', { headers }))
    await expect(api.analogy(concept, vi.fn())).rejects.toThrow('模型超时')
    respond(new Response('data: {"delta":"片段"}\n\n', { headers }))
    await expect(api.analogy(concept, vi.fn())).rejects.toThrow(/中断/)
  })
})
