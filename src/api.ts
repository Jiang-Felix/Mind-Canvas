import type { ChatMessage, Concept, Edge, Graph, IncrementalGraph, Mastery, Proposals } from './model'

export type Health = {
  mode: 'local' | 'model'
  status: 'ok' | 'degraded'
  model: string | null
  detail: string
}

export type Trace = {
  agent_name: string
  latency_ms: number
  input_summary: string
  reasoning_summary: string
  mode: Health['mode']
  pruned_edges?: number
}

export type Step = { concept_id: string; reason: string; priority: number }
type Result<T> = T & { trace: Trace }
type OnDelta = (delta: string) => void
type StreamEvent<T> = { delta?: string; reset?: boolean; error?: string; result?: Result<T> }

function index({ id, title, summary }: Concept) {
  return { id, title, summary }
}

function context(concept: Concept) {
  return {
    concept: index(concept),
    history: concept.socratic_logs.map(({ question, answer, feedback }) => ({
      question,
      answer,
      feedback,
    })),
  }
}

async function request(path: string, signal?: AbortSignal, body?: object) {
  const options = body
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    : {}
  const response = await fetch('/api/' + path, { ...options, signal }).catch((error) => {
    if (signal?.aborted || error.name === 'AbortError') throw error
    throw new Error('无法连接思绪沙盘服务，请检查后端是否启动。')
  })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    signal?.throwIfAborted()
    if (typeof error?.detail === 'string') throw new Error(error.detail)
    if (response.status === 422) throw new Error('提交的资料格式或长度不符合要求，请检查后重试。')
    throw new Error('服务请求失败（' + response.status + '），请检查后端是否正常运行。')
  }
  return response
}

function parseJson(text: string) {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('服务返回的数据格式有误，请检查后端连接。')
  }
}

async function readStream<T>(response: Response, onDelta: OnDelta, signal?: AbortSignal) {
  if (!response.body) throw new Error('智能体未返回内容，请重试。')
  const reader = response.body.pipeThrough(new TextDecoderStream(), { signal }).getReader()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read().catch(() => {
        signal?.throwIfAborted()
        throw new Error('智能体响应中断，请重试。')
      })
      signal?.throwIfAborted()
      if (done) throw new Error('智能体响应中断，请重试。')
      // 网络分片可能切断汉字、换行符或事件，等收到空行再解析。
      const frames = (buffer + value).split(/\r?\n\r?\n/)
      buffer = frames.pop()!
      for (const frame of frames) {
        signal?.throwIfAborted()
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n')
        if (!data) continue
        const event: StreamEvent<T> = parseJson(data)
        if (event.error) throw new Error(event.error)
        // 模型重试时用空串清除上一次生成的预览。
        if (event.reset) onDelta('')
        if (event.delta) onDelta(event.delta)
        if (event.result) return event.result
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function run<T>(
  path: string,
  body: object,
  signal?: AbortSignal,
  onDelta?: OnDelta,
): Promise<Result<T>> {
  const response = await request('agents/' + path + (onDelta ? '?stream=true' : ''), signal, body)
  const result =
    onDelta && response.headers.get('Content-Type')?.includes('text/event-stream')
      ? await readStream<T>(response, onDelta, signal)
      : parseJson(await response.text())
  if (!result?.trace) throw new Error('智能体返回了不完整的结果，请重试。')
  return result
}

export const api = {
  async testConnection(signal?: AbortSignal): Promise<Health> {
    const response = await request('health/test', signal, {})
    return parseJson(await response.text())
  },
  async health(signal?: AbortSignal): Promise<Health> {
    const response = await request('health', signal)
    const result = parseJson(await response.text())
    if (result?.mode !== 'local' && result?.mode !== 'model') {
      throw new Error('服务状态未知，请检查后端连接。')
    }
    return result
  },

  decompose(text: string, title: string, signal?: AbortSignal) {
    return run<Graph>('decompose', { text, title }, signal)
  },

  async chat(
    canvasId: string,
    messages: Pick<ChatMessage, 'role' | 'content'>[],
    concepts: Concept[],
    references: string[],
    onDelta: OnDelta,
    signal?: AbortSignal,
  ) {
    type Reply = Pick<ChatMessage, 'id' | 'role' | 'content' | 'created_at'>
    const result = await run<{ message: Reply }>(
      'chat',
      {
        canvas_id: canvasId,
        messages: messages.slice(-20).map(({ role, content }) => ({ role, content })),
        canvas_manifest: concepts.map(index),
        referenced_node_ids: references,
      },
      signal,
      onDelta,
    )
    const m = result.message
    if (m?.role !== 'assistant' || typeof m.content !== 'string' || !m.content.trim()) {
      throw new Error('未收到完整的探索回复，请重试。')
    }
    return result
  },

  async append(
    text: string,
    concepts: Concept[],
    edges: Edge[],
    signal?: AbortSignal,
    excerptContext?: string,
  ) {
    const result = await run<IncrementalGraph>(
      'decompose',
      {
        text,
        mode: 'append',
        source_type: excerptContext === undefined ? 'document' : 'chat_excerpt',
        excerpt_context: excerptContext,
        existing_graph: {
          nodes: concepts.map(index),
          edges: edges.map(({ source, target, relation_type, label }) => ({
            source,
            target,
            relation_type,
            label,
          })),
        },
      },
      signal,
    )
    // Older servers ignore the mode and return a full graph with no reuse metadata.
    if (!result.stats || !Array.isArray(result.reused_nodes)) {
      throw new Error('服务未返回增量建图结果。请重启最新版后端后再追加，当前画布已保留。')
    }
    return result
  },

  analogy(concept: Concept, onDelta: OnDelta, signal?: AbortSignal) {
    return run<{ analogy: string; counterexample: string }>(
      'analogy',
      { concept: index(concept) },
      signal,
      onDelta,
    )
  },

  compare(
    concept: Concept,
    other: Concept,
    intent: 'compare' | 'cause',
    onDelta: OnDelta,
    signal?: AbortSignal,
  ) {
    return run<{ label: string; comparison_note: string }>(
      'analogy',
      { concept: index(concept), other: index(other), intent },
      signal,
      onDelta,
    )
  },

  ask(concept: Concept, signal?: AbortSignal) {
    return run<{ question: string }>('socratic/ask', context(concept), signal)
  },

  evaluate(concept: Concept, question: string, answer: string, signal?: AbortSignal) {
    return run<{ feedback: string; suggested_mastery: Mastery | null }>(
      'socratic/evaluate',
      { ...context(concept), question, answer },
      signal,
    )
  },

  consolidate(nodes: Concept[], brain: Concept[], signal?: AbortSignal) {
    return run<Proposals>(
      'consolidate',
      {
        nodes: nodes.map((c) => ({ ...index(c), domain_tag: c.domain_tag })),
        brain_index: brain.map((c) => ({
          ...index(c),
          domain_tag: c.domain_tag,
          summary: c.summary.replace(/\s+/g, ' ').slice(0, 160),
        })),
      },
      signal,
    )
  },

  plan(nodes: Concept[], edges: Edge[], signal?: AbortSignal) {
    return run<{ steps: Step[] }>(
      'plan',
      {
        nodes: nodes.map((node) => ({ ...index(node), mastery: node.mastery })),
        // 规划接口把连线视为有向依赖。对比和跨画布关联没有先后顺序。
        edges: edges
          .filter((edge) => !['compare', 'contrast', 'cross'].includes(edge.relation_type))
          .map(({ source, target, label }) => ({ source, target, label })),
      },
      signal,
    )
  },
}
