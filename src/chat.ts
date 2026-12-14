import {
  appendGraph,
  chatMessage,
  type ChatMessage,
  type Concept,
  type IncrementalGraph,
  type SourceChatRef,
  type Workspace,
} from './model'

export type Extraction = { messageIds: string[]; excerpt?: string; batch?: boolean }

function getCanvas(ws: Workspace, canvasId: string) {
  const canvas = ws.canvases.find((c) => c.canvas_id === canvasId)
  if (!canvas) throw new Error('找不到对话所在画布，请重新打开画布。')
  return canvas
}

function withMessages(ws: Workspace, canvasId: string, chat_messages: ChatMessage[]): Workspace {
  return {
    ...ws,
    canvases: ws.canvases.map((c) => (c.canvas_id === canvasId ? { ...c, chat_messages } : c)),
  }
}

export function appendMessages(ws: Workspace, canvasId: string, messages: ChatMessage[]): Workspace {
  const canvas = getCanvas(ws, canvasId)
  if (!messages.length) return ws
  const old = canvas.chat_messages ?? []
  const seen = new Set(old.map((m) => m.id))
  const local = new Set(canvas.node_refs.map((r) => r.concept_id))
  const incoming = messages.map((m) => {
    const result = chatMessage.safeParse(m)
    if (!result.success || !result.data.content.trim()) throw new Error('消息内容或格式有误，无法保存对话。')
    const item = result.data
    if (seen.has(item.id)) throw new Error('对话中存在重复的消息 ID。')
    seen.add(item.id)
    if (
      item.referenced_node_ids.some((id) => !local.has(id)) ||
      item.crystallized_refs.some((r) => !local.has(r.node_id))
    )
      throw new Error('引用的概念已移出当前画布，请重新选择。')
    return item
  })
  return withMessages(ws, canvasId, [...old, ...incoming])
}

function selected(messages: ChatMessage[], selection: Extraction) {
  const ids = new Set(selection.messageIds)
  const items = messages.filter((m) => ids.has(m.id))
  if (!ids.size || items.length !== ids.size || items.some((m) => !m.content.trim()))
    throw new Error('所选消息不存在或没有内容，请重新选择。')
  const batch = !!selection.batch || items.length > 1
  const excerpt = selection.excerpt?.trim()
  if (!batch && items[0].role !== 'assistant') throw new Error('请选择助手回复。')
  if (excerpt !== undefined && (!excerpt || batch)) throw new Error('请在一条助手回复中选取文本。')
  return { items, batch, excerpt }
}

// Use Unicode code points to keep emoji intact on excerpt boundaries.
function near(text: string, match: string, limit: number) {
  const index = text.indexOf(match)
  if (index < 0)
    return Array.from(text)
      .slice(0, limit * 2)
      .join('')
  const before = Array.from(text.slice(0, index)).slice(-limit).join('')
  const after = Array.from(text.slice(index)).slice(0, limit).join('')
  return before + after
}

function surroundings(content: string, excerpt: string) {
  const at = content.indexOf(excerpt)
  if (at >= 0) {
    const before = Array.from(content.slice(0, at)).slice(-300).join('').trim()
    const after = Array.from(content.slice(at + excerpt.length))
      .slice(0, 300)
      .join('')
      .trim()
    return [before, after].filter(Boolean).join('\n…\n')
  }
  // Rendered Markdown and formulas may not be literal substrings of the source.
  const anchor = excerpt.match(/[\p{L}\p{N}]{3,20}/gu)?.find((token) => content.includes(token))
  return near(content, anchor ?? excerpt, 300)
}

export function prepareExcerpt(
  messages: ChatMessage[],
  selection: Extraction,
): { text: string; context: string } {
  const { items, batch, excerpt } = selected(messages, selection)
  const first = items[0]
  const text = batch
    ? items.map((m) => (m.role === 'user' ? '用户：' : '助手：') + m.content.trim()).join('\n\n')
    : (excerpt ?? first.content.trim())
  if (Array.from(text).length > 100000) throw new Error('选中的对话超过 10 万字，请分批提炼。')
  if (batch) return { text, context: '' }
  if (excerpt) return { text, context: surroundings(first.content, excerpt) }
  const question = messages
    .slice(0, messages.indexOf(first))
    .reverse()
    .find((m) => m.role === 'user')
  return {
    text,
    context: Array.from(question?.content.trim() ?? '')
      .slice(0, 1200)
      .join(''),
  }
}

function mark(message: ChatMessage, node: Concept, excerpt: string): ChatMessage {
  if (message.crystallized_refs.some((r) => r.node_id === node.id)) return message
  const ref = { node_id: node.id, node_title: node.title, excerpt }
  return { ...message, crystallized_refs: [...message.crystallized_refs, ref] }
}

export function attachExcerpt(
  ws: Workspace,
  canvasId: string,
  messageId: string,
  nodeId: string,
  excerpt: string,
): Workspace {
  const canvas = getCanvas(ws, canvasId)
  const messages = canvas.chat_messages ?? []
  const {
    items: [message],
    excerpt: text,
  } = selected(messages, { messageIds: [messageId], excerpt })
  const node = ws.global_concepts.find((c) => c.id === nodeId)
  if (!node || !canvas.node_refs.some((r) => r.concept_id === nodeId))
    throw new Error('目标概念已不在当前画布，请重新选择。')
  if (!text) throw new Error('请选择要保存的文本。')
  const updated = mark(message, node, text)
  let next = ws
  if (updated !== message)
    next = withMessages(
      ws,
      canvasId,
      messages.map((m) => (m === message ? updated : m)),
    )
  if (('\n\n' + node.notes.trim() + '\n\n').includes('\n\n' + text + '\n\n')) return next
  const notes = node.notes ? node.notes + '\n\n' + text : text
  return { ...next, global_concepts: next.global_concepts.map((c) => (c === node ? { ...node, notes } : c)) }
}

function key(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

// A batch can contain several independent topics. Match direct mentions, node
// citations and phrases from the definition before falling back to one reply.
function contributors(items: ChatMessage[], node: Concept, note?: string) {
  if (items.length === 1) return items
  const name = key(node.title)
  const phrases = [node.summary, note ?? '']
    .flatMap((s) => s.split(/[。！？；，,.!?;\n]/u))
    .map(key)
    .filter((s) => s.length >= 6)
  const matches = items
    .map((message) => {
      const content = key(message.content)
      const score =
        Number(!!name && content.includes(name)) * 4 +
        Number(message.referenced_node_ids.includes(node.id)) * 2 +
        Number(phrases.some((part) => content.includes(part))) * 6
      return { message, score }
    })
    .filter((m) => m.score > 0)
  matches.sort(
    (a, b) =>
      b.score - a.score || Number(b.message.role === 'assistant') - Number(a.message.role === 'assistant'),
  )
  if (matches.length) return matches.map((m) => m.message)
  return [[...items].reverse().find((m) => m.role === 'assistant') ?? items.at(-1)!]
}

export function crystallize(
  ws: Workspace,
  canvasId: string,
  selection: Extraction,
  graph: IncrementalGraph,
): ReturnType<typeof appendGraph> {
  const messages = getCanvas(ws, canvasId).chat_messages ?? []
  const { items, excerpt } = selected(messages, selection)
  const result = appendGraph(ws, canvasId, graph)
  const { addedIds, reusedIds } = result
  if (addedIds.length > 4) throw new Error('每次最多提炼 4 个新概念，请缩小选择范围。')
  if (!addedIds.length && !reusedIds.length) return result
  const nodes = new Map(result.workspace.global_concepts.map((c) => [c.id, c]))
  const notes = new Map(graph.reused_nodes.map((r) => [r.id, r.supplementary_note]))
  const origins = new Map<string, SourceChatRef>()
  const changes = new Map<string, ChatMessage>()
  for (const id of [...addedIds, ...reusedIds]) {
    const node = nodes.get(id)!
    const sources = contributors(items, node, notes.get(id))
    for (const m of sources) {
      const quote = excerpt ?? (m.content.length <= 600 ? m.content.trim() : near(m.content, node.title, 300))
      const updated = mark(changes.get(m.id) ?? m, node, quote)
      if (updated !== m) changes.set(m.id, updated)
      if (m === sources[0] && addedIds.includes(id) && !node.source_chat_ref)
        origins.set(id, { canvas_id: canvasId, message_id: m.id, excerpt: quote })
    }
  }
  let next = result.workspace
  if (changes.size)
    next = withMessages(
      next,
      canvasId,
      messages.map((m) => changes.get(m.id) ?? m),
    )
  if (origins.size)
    next = {
      ...next,
      global_concepts: next.global_concepts.map((c) =>
        origins.has(c.id) ? { ...c, source_chat_ref: origins.get(c.id)! } : c,
      ),
    }
  return { ...result, workspace: next }
}
