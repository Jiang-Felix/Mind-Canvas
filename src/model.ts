import { z } from 'zod'
import { layout, layoutAppended } from './layout'

// IDs also become React Flow handles and keys in a position map.
const id = z
  .string()
  .regex(/^[\p{L}\p{N}_-]+$/u)
  .refine((value) => !(value in Object.prototype))
const title = z.string().refine((value) => value.trim().length > 0)
const createdAt = z.string().refine((date) => Number.isFinite(Date.parse(date)))
const point = z.object({ x: z.number(), y: z.number() })
const mastery = z.enum(['unlearned', 'weak', 'vague', 'mastered'])
const analogy = z.object({ id, analogy: z.string(), counterexample: z.string() })
const socraticLog = z.object({
  id,
  question: z.string(),
  answer: z.string().optional(),
  feedback: z.string().optional(),
  suggested_mastery: mastery.nullish(),
})
export const chatMessage = z.object({
  id,
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  created_at: createdAt,
  referenced_node_ids: z.array(id).default([]),
  crystallized_refs: z
    .array(z.object({ node_id: id, node_title: title, excerpt: z.string().optional() }))
    .default([]),
})
const sourceChatRef = z.object({ canvas_id: id, message_id: id, excerpt: z.string() })
const concept = z.object({
  id,
  title,
  summary: z.string(),
  domain_tag: z.string(),
  mastery,
  analogies: z.array(analogy),
  socratic_logs: z.array(socraticLog),
  source_canvas_ids: z.array(id),
  source_chat_ref: sourceChatRef.nullish(),
  notes: z.string().default(''),
})
const relationType = z.enum(['prerequisite', 'causal', 'evolution', 'contrast'])
const priority = z.enum(['core', 'secondary'])
const edge = z.object({
  id,
  source: id,
  target: id,
  label: z.string(),
  relation_type: relationType.or(z.enum(['cross', 'compare', 'cause'])),
  priority: priority.optional(),
  comparison_note: z.string().optional(),
})
const nodeRef = point.extend({ concept_id: id, status: z.enum(['draft', 'synced']) })
// Older review clients sometimes wrote null instead of omitting optional
// fields. Match the server's ReviewSession and ReviewStepRecord defaults.
const nullAsMissing = (value: unknown) => value ?? undefined
const reviewStepRecord = z.object({
  concept_id: id,
  reason: z.preprocess(nullAsMissing, z.string().default('')),
  priority: z
    .preprocess(nullAsMissing, z.number().int().default(2))
    .transform((n) => Math.max(1, Math.min(4, n))),
})
export const reviewSession = z.object({
  plan_id: id,
  node_ids: z.array(id),
  steps: z.preprocess(nullAsMissing, z.array(reviewStepRecord).default([])),
  current_index: z.preprocess(nullAsMissing, z.number().int().nonnegative().default(0)),
  completed_node_ids: z.preprocess(nullAsMissing, z.array(id).default([])),
  initial_mastery: z.preprocess(nullAsMissing, z.record(id, mastery).default({})),
  status: z.preprocess(nullAsMissing, z.enum(['idle', 'active', 'completed']).default('idle')),
})
const canvas = z.object({
  canvas_id: id,
  title,
  created_at: createdAt,
  node_refs: z.array(nodeRef),
  edge_ids: z.array(id),
  chat_messages: z.array(chatMessage).optional(),
  review_session: reviewSession.nullish(),
})
const workspace = z.object({
  global_concepts: z.array(concept),
  global_edges: z.array(edge),
  canvases: z.array(canvas),
  brain_positions: z.record(id, point).default({}),
  brain_review_session: reviewSession.nullish(),
})

export type Mastery = z.infer<typeof mastery>
export type Analogy = z.infer<typeof analogy>
export type SocraticLog = z.infer<typeof socraticLog>
export type ChatMessage = z.infer<typeof chatMessage>
export type SourceChatRef = z.infer<typeof sourceChatRef>
export type Concept = z.infer<typeof concept>
export type Edge = z.infer<typeof edge>
export type NodeRef = z.infer<typeof nodeRef>
export type ReviewStepRecord = z.infer<typeof reviewStepRecord>
export type ReviewSession = z.infer<typeof reviewSession>
export type Canvas = z.infer<typeof canvas>
export type Workspace = z.infer<typeof workspace>

export type Graph = {
  title: string
  nodes: Pick<Concept, 'id' | 'title' | 'summary' | 'domain_tag'>[]
  edges: (Pick<Edge, 'source' | 'target' | 'label'> & Partial<Pick<Edge, 'relation_type' | 'priority'>>)[]
}
const count = z.number().int().nonnegative()
const incrementalGraph = z.object({
  title,
  nodes: z.array(z.object({ id: title, title, summary: title, domain_tag: title })).max(10),
  edges: z.array(
    z.object({ source: title, target: title, label: title, relation_type: relationType, priority }),
  ),
  reused_nodes: z.array(z.object({ id, supplementary_note: z.string().optional() })),
  stats: z.object({ added_nodes: count, reused_nodes: count, added_edges: count, pruned_edges: count }),
})
export type IncrementalGraph = z.infer<typeof incrementalGraph>
export type DomainProposal = { concept_id: string; domain_tag: string; reason: string }
export type Proposals = {
  merge_proposals: { source: string; target: string; reason: string }[]
  cross_links: { source: string; target: string; label: string }[]
  domain_proposals?: DomainProposal[]
}

export function uid(): string {
  return (
    crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(
      '',
    )
  )
}

function uniqueIds(ids: string[]) {
  const values = new Set(ids)
  if (values.size !== ids.length) throw new Error('备份中存在重复的 ID')
  return values
}

export function parseWorkspace(text: string): Workspace {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('无法解析 JSON，请选择有效的工作区备份')
  }
  const parsed = workspace.safeParse(raw)
  if (!parsed.success) {
    throw new Error('工作区数据格式错误，请检查 ' + (parsed.error.issues[0].path.join('.') || 'JSON 结构'))
  }
  const ws = parsed.data
  const concepts = uniqueIds(ws.global_concepts.map((c) => c.id))
  const canvases = uniqueIds(ws.canvases.map((c) => c.canvas_id))
  const edges = new Map(ws.global_edges.map((e) => [e.id, e]))
  if (edges.size !== ws.global_edges.length) throw new Error('关系 ID 重复')
  for (const c of ws.global_concepts) {
    uniqueIds(c.analogies.map((a) => a.id))
    uniqueIds(c.socratic_logs.map((q) => q.id))
    for (const source of uniqueIds(c.source_canvas_ids)) {
      if (!canvases.has(source)) throw new Error('找不到概念的来源画布')
    }
  }
  for (const e of ws.global_edges) {
    if (e.source === e.target || !concepts.has(e.source) || !concepts.has(e.target)) {
      throw new Error('关系两端必须是不同的有效概念')
    }
  }
  for (const c of ws.canvases) {
    uniqueIds((c.chat_messages ?? []).map((message) => message.id))
    const nodes = uniqueIds(c.node_refs.map((r) => r.concept_id))
    for (const ref of nodes) {
      if (!concepts.has(ref)) throw new Error('画布中存在无效的概念引用')
    }
    for (const edgeId of uniqueIds(c.edge_ids)) {
      const e = edges.get(edgeId)
      if (!e || !nodes.has(e.source) || !nodes.has(e.target)) throw new Error('画布中存在无效的关系引用')
    }
  }
  for (const key of Object.keys(ws.brain_positions)) {
    if (!concepts.has(key)) throw new Error('坐标对应的概念不存在')
  }
  return ws
}

// Synced concepts survive even after their last canvas reference disappears.
export function brainIds(ws: Workspace): string[] {
  const drafts = new Set<string>()
  const synced = new Set<string>()
  for (const c of ws.canvases) {
    for (const r of c.node_refs) {
      if (r.status === 'draft') drafts.add(r.concept_id)
      else synced.add(r.concept_id)
    }
  }
  return ws.global_concepts.map((c) => c.id).filter((key) => !drafts.has(key) || synced.has(key))
}

function createCanvas(
  canvas_id: string,
  name: string,
  ids: string[],
  edges: Edge[],
  status: NodeRef['status'],
): Canvas {
  const positions = layout(ids, edges)
  return {
    canvas_id,
    title: name.trim() || '未命名画布',
    created_at: new Date().toISOString(),
    node_refs: ids.map((concept_id) => ({ concept_id, status, ...positions[concept_id] })),
    edge_ids: edges.map((e) => e.id),
  }
}

function draftConcept(n: Graph['nodes'][number], id: string, canvasId: string): Concept {
  return {
    id,
    title: n.title,
    summary: n.summary,
    domain_tag: n.domain_tag,
    mastery: 'unlearned',
    notes: '',
    source_canvas_ids: [canvasId],
    socratic_logs: [],
    analogies: [],
  }
}

export function addGraph(ws: Workspace, graph: Graph): Workspace {
  const canvasId = uid()
  const ids = new Map(graph.nodes.map((n) => [n.id, uid()]))
  if (ids.size !== graph.nodes.length) throw new Error('拆解结果包含重复概念 ID')
  const nodes = graph.nodes.map((n) => draftConcept(n, ids.get(n.id)!, canvasId))
  const edges: Edge[] = graph.edges.map((e) => {
    const source = ids.get(e.source)
    const target = ids.get(e.target)
    if (!source || !target || source === target) throw new Error('拆解结果包含无效的关系')
    return {
      id: uid(),
      source,
      target,
      label: e.label,
      relation_type: e.relation_type ?? 'prerequisite',
      ...(e.priority ? { priority: e.priority } : {}),
    }
  })
  return {
    ...ws,
    global_concepts: [...ws.global_concepts, ...nodes],
    global_edges: [...ws.global_edges, ...edges],
    canvases: [...ws.canvases, createCanvas(canvasId, graph.title, [...ids.values()], edges, 'draft')],
  }
}

function relationKey({ source, target, relation_type }: Pick<Edge, 'source' | 'target' | 'relation_type'>) {
  const kind = relation_type === 'cause' ? 'causal' : relation_type === 'compare' ? 'contrast' : relation_type
  const endpoints = [source, target]
  if (kind === 'contrast') endpoints.sort()
  return JSON.stringify([kind, ...endpoints])
}

// The complete delta is computed before the caller commits a single history
// entry. Temporary IDs are local to this response, never to another canvas.
export function appendGraph(ws: Workspace, canvasId: string, graph: IncrementalGraph) {
  const current = ws.canvases.find((c) => c.canvas_id === canvasId)
  if (!current) throw new Error('目标画布不存在，请重新选择画布。')
  const parsed = incrementalGraph.safeParse(graph)
  if (!parsed.success) throw new Error('增量拆解结果格式有误，请检查后端版本后重试。')
  const { nodes, edges, reused_nodes, stats } = parsed.data
  if (
    stats.added_nodes !== nodes.length ||
    stats.added_edges !== edges.length ||
    stats.reused_nodes !== reused_nodes.length
  )
    throw new Error('增量拆解数量与内容不一致，请重新拆解。')

  const localIds = new Set(current.node_refs.map((r) => r.concept_id))
  const local = new Map(ws.global_concepts.filter((c) => localIds.has(c.id)).map((c) => [c.id, c]))
  const seenTitles = new Set([...local.values()].map((c) => c.title.trim()))
  const remap = new Map<string, string>()
  const added = nodes.map((n) => {
    if (localIds.has(n.id) || remap.has(n.id) || seenTitles.has(n.title.trim()))
      throw new Error('增量拆解返回了重复概念，请重新拆解。')
    const key = uid()
    remap.set(n.id, key)
    seenTitles.add(n.title.trim())
    return draftConcept(n, key, canvasId)
  })

  const reused = new Set<string>()
  const notes = new Map<string, string>()
  for (const { id, supplementary_note } of reused_nodes) {
    const known = local.get(id)
    if (!known || reused.has(id)) throw new Error('复用概念重复或不属于当前画布，请重新拆解。')
    reused.add(id)
    const text = supplementary_note?.trim()
    if (!text || ('\n\n' + known.notes.trim() + '\n\n').includes('\n\n' + text + '\n\n')) continue
    notes.set(id, known.notes ? known.notes + '\n\n' + text : text)
  }

  const existingEdges = new Set(current.edge_ids)
  const seen = new Set(ws.global_edges.filter((e) => existingEdges.has(e.id)).map(relationKey))
  const anchors = new Set<string>()
  const links: Edge[] = []
  const resolve = (key: string) => remap.get(key) ?? (local.has(key) ? key : undefined)
  for (const edge of edges) {
    const source = resolve(edge.source)
    const target = resolve(edge.target)
    if (!source || !target || source === target) throw new Error('增量拆解包含无效的连线，请重新拆解。')
    const resolved = { ...edge, source, target }
    const key = relationKey(resolved)
    if (seen.has(key)) continue
    seen.add(key)
    if (local.has(source)) anchors.add(source)
    if (local.has(target)) anchors.add(target)
    links.push({ ...resolved, id: uid() })
  }
  const addedIds = added.map((n) => n.id)
  const edgeIds = links.map((e) => e.id)
  const result = { workspace: ws, addedIds, reusedIds: [...reused], edgeIds, anchorIds: [...anchors] }
  if (!added.length && !links.length && !notes.size) return result

  const positions = layoutAppended(addedIds, links, current.node_refs)
  const refs: NodeRef[] = addedIds.map((concept_id) => ({
    concept_id,
    status: 'draft',
    ...positions[concept_id],
  }))
  const updated: Workspace = {
    ...ws,
    global_concepts: [
      ...ws.global_concepts.map((c) => (notes.has(c.id) ? { ...c, notes: notes.get(c.id)! } : c)),
      ...added,
    ],
    global_edges: links.length ? [...ws.global_edges, ...links] : ws.global_edges,
    canvases:
      refs.length || links.length
        ? ws.canvases.map((c) =>
            c !== current
              ? c
              : {
                  ...c,
                  node_refs: [...c.node_refs, ...refs],
                  edge_ids: [...c.edge_ids, ...edgeIds],
                },
          )
        : ws.canvases,
  }
  return { ...result, workspace: updated }
}

export function deriveCanvas(ws: Workspace, conceptIds: string[], name: string): Workspace {
  const known = new Set(brainIds(ws))
  const nodes = new Set(conceptIds.filter((key) => known.has(key)))
  if (!nodes.size) throw new Error('请选择已入脑的概念')
  const canvasId = uid()
  const edges = ws.global_edges.filter((e) => nodes.has(e.source) && nodes.has(e.target))
  return {
    ...ws,
    global_concepts: ws.global_concepts.map((c) =>
      nodes.has(c.id) ? { ...c, source_canvas_ids: [...c.source_canvas_ids, canvasId] } : c,
    ),
    canvases: [...ws.canvases, createCanvas(canvasId, name, [...nodes], edges, 'synced')],
  }
}

function removeReferences(c: Canvas, removed: Set<string>, edges: Set<string>): Canvas {
  const node_refs = c.node_refs.filter((r) => !removed.has(r.concept_id))
  if (node_refs.length === c.node_refs.length && !c.review_session?.node_ids.some((id) => removed.has(id)))
    return c
  const next = { ...c, node_refs, edge_ids: c.edge_ids.filter((id) => !edges.has(id)) }
  if (c.review_session) {
    const session = remapReviewSession(c.review_session, new Set(node_refs.map((r) => r.concept_id)))
    next.review_session = session.node_ids.length ? session : null
  }
  return next
}

export function deleteFromBrain(ws: Workspace, conceptIds: string[]): Workspace {
  const existing = new Set(brainIds(ws))
  const targets = new Set(conceptIds.filter((id) => existing.has(id)))
  if (!targets.size) return ws
  const removedEdges = new Set(
    ws.global_edges.filter((e) => targets.has(e.source) || targets.has(e.target)).map((e) => e.id),
  )
  const brain_positions = { ...ws.brain_positions }
  for (const id of targets) {
    delete brain_positions[id]
    existing.delete(id)
  }
  const next: Workspace = {
    ...ws,
    global_concepts: ws.global_concepts.filter((c) => !targets.has(c.id)),
    global_edges: ws.global_edges.filter((e) => !removedEdges.has(e.id)),
    brain_positions,
    canvases: ws.canvases.map((c) => removeReferences(c, targets, removedEdges)),
  }
  if (ws.brain_review_session) {
    const session = remapReviewSession(ws.brain_review_session, existing)
    next.brain_review_session = session.node_ids.length ? session : null
  }
  return next
}

export function unlink(ws: Workspace, canvasId: string, conceptIds: string[]): Workspace {
  const removed = new Set(conceptIds)
  const current = ws.canvases.find((c) => c.canvas_id === canvasId)
  if (!current?.node_refs.some((r) => removed.has(r.concept_id))) return ws
  const discard = new Set(
    current.node_refs
      .filter((r) => r.status === 'draft' && removed.has(r.concept_id))
      .map((r) => r.concept_id),
  )
  for (const c of ws.canvases) {
    if (c !== current) for (const r of c.node_refs) discard.delete(r.concept_id)
  }
  const hidden = new Set(
    ws.global_edges.filter((e) => removed.has(e.source) || removed.has(e.target)).map((e) => e.id),
  )
  const brain_positions = { ...ws.brain_positions }
  for (const key of discard) delete brain_positions[key]
  return {
    ...ws,
    global_concepts: ws.global_concepts.filter((c) => !discard.has(c.id)),
    global_edges: ws.global_edges.filter((e) => !discard.has(e.source) && !discard.has(e.target)),
    brain_positions,
    canvases: ws.canvases.map((c) => (c === current ? removeReferences(c, removed, hidden) : c)),
  }
}

export function removeCanvas(ws: Workspace, canvasId: string): Workspace {
  const current = ws.canvases.find((c) => c.canvas_id === canvasId)
  if (!current) return ws
  const next = unlink(
    ws,
    canvasId,
    current.node_refs.map((r) => r.concept_id),
  )
  return {
    ...next,
    global_concepts: next.global_concepts.map((c) => ({
      ...c,
      ...(c.source_chat_ref?.canvas_id === canvasId ? { source_chat_ref: null } : {}),
      source_canvas_ids: c.source_canvas_ids.filter((key) => key !== canvasId),
    })),
    canvases: next.canvases.filter((c) => c.canvas_id !== canvasId),
  }
}

function mergeHistory<T extends { id: string }>(original: T[], incoming: T[]) {
  const seen = new Set(original.map((item) => item.id))
  return [...original, ...incoming.map((item) => (seen.has(item.id) ? { ...item, id: uid() } : item))]
}

function mergeConcept(known: Concept, incoming: Concept): Concept {
  const definition =
    known.summary !== incoming.summary && incoming.summary
      ? incoming.title + '（补充定义）' + incoming.summary
      : ''
  return {
    ...known,
    ...(!known.source_chat_ref && incoming.source_chat_ref
      ? { source_chat_ref: incoming.source_chat_ref }
      : {}),
    mastery: known.mastery === 'unlearned' ? incoming.mastery : known.mastery,
    analogies: mergeHistory(known.analogies, incoming.analogies),
    socratic_logs: mergeHistory(known.socratic_logs, incoming.socratic_logs),
    source_canvas_ids: [...new Set([...known.source_canvas_ids, ...incoming.source_canvas_ids])],
    notes: [known.notes, definition, incoming.notes].filter(Boolean).join('\n\n'),
  }
}

// Keep the cursor on its concept as IDs coalesce or disappear. The surviving
// concept's own step and initial mastery take precedence over merged drafts.
export function remapReviewSession(
  s: ReviewSession,
  validIds?: Set<string>,
  resolve: (id: string) => string = (id) => id,
): ReviewSession {
  const mapped = s.node_ids.map(resolve)
  const original = new Set(s.node_ids)
  const included = new Set(
    mapped.filter((id) => typeof id === 'string' && id && (!validIds || validIds.has(id))),
  )
  const node_ids = [...included]
  const stepById = new Map<string, ReviewStepRecord>()
  for (const step of s.steps ?? []) {
    if (!step?.concept_id || !original.has(step.concept_id)) continue
    const concept_id = resolve(step.concept_id)
    const existing = stepById.get(concept_id)
    if (!existing || (step.concept_id === concept_id && existing.concept_id !== concept_id))
      stepById.set(concept_id, step)
  }
  const steps = node_ids.map((concept_id) => {
    const step = stepById.get(concept_id)
    if (!step) return { concept_id, reason: '复习该概念的定义与边界。', priority: 2 }
    return {
      concept_id,
      reason: typeof step.reason === 'string' ? step.reason : '',
      priority: Number.isFinite(step.priority) ? Math.max(1, Math.min(4, Math.round(step.priority))) : 2,
    }
  })
  const initial_mastery: Record<string, Mastery> = {}
  for (const [key, value] of Object.entries(s.initial_mastery ?? {})) {
    if (!original.has(key)) continue
    const id = resolve(key)
    if (included.has(id) && mastery.options.includes(value) && (id === key || !(id in initial_mastery)))
      initial_mastery[id] = value
  }
  const done = new Set(
    (s.completed_node_ids ?? [])
      .filter((id) => original.has(id))
      .map(resolve)
      .filter((id) => included.has(id)),
  )
  const finished = !!node_ids.length && done.size === node_ids.length
  const previous = Number.isFinite(s.current_index)
    ? Math.max(0, Math.min(Math.trunc(s.current_index), mapped.length - 1))
    : 0
  let current_index = node_ids.indexOf(mapped[previous])
  if (current_index < 0 || (s.status === 'completed' && !finished)) {
    // Older sessions could be marked complete simply by jumping to the end.
    const pending = (id: string) => included.has(id) && !done.has(id)
    const next = mapped.slice(previous).find(pending) ?? node_ids.find(pending)
    current_index = next ? node_ids.indexOf(next) : Math.max(0, node_ids.length - 1)
  }
  return {
    plan_id: s.plan_id || uid(),
    node_ids,
    steps,
    current_index,
    completed_node_ids: [...done],
    initial_mastery,
    status: s.status === 'idle' ? 'idle' : finished ? 'completed' : 'active',
  }
}

function remapReview(c: Canvas, resolve: (id: string) => string) {
  const s = c.review_session
  if (!s || !s.node_ids.some((id) => resolve(id) !== id)) return {}
  return { review_session: remapReviewSession(s, undefined, resolve) }
}

function remapChat(c: Canvas, resolve: (id: string) => string) {
  if (!c.chat_messages?.length) return {}
  return {
    chat_messages: c.chat_messages.map((m) => {
      const seen = new Set<string>()
      const crystallized = []
      for (const r of m.crystallized_refs) {
        const node_id = resolve(r.node_id)
        if (seen.has(node_id)) continue
        seen.add(node_id)
        crystallized.push({ ...r, node_id })
      }
      return {
        ...m,
        referenced_node_ids: [...new Set(m.referenced_node_ids.map(resolve))],
        crystallized_refs: crystallized,
      }
    }),
  }
}

export function consolidate(ws: Workspace, canvasId: string, approved: Proposals): Workspace {
  const current = ws.canvases.find((c) => c.canvas_id === canvasId)
  if (!current) return ws
  const local = new Set(current.node_refs.map((r) => r.concept_id))
  const brain = new Set(brainIds(ws))
  const concepts = new Map(ws.global_concepts.map((c) => [c.id, c]))
  const merged = new Map<string, string>()
  const brain_positions = { ...ws.brain_positions }

  for (const { source, target } of approved.merge_proposals) {
    if (!local.has(source) || brain.has(source) || !brain.has(target) || merged.has(source)) continue
    concepts.set(target, mergeConcept(concepts.get(target)!, concepts.get(source)!))
    concepts.delete(source)
    delete brain_positions[source]
    merged.set(source, target)
  }

  for (const { concept_id, domain_tag } of approved.domain_proposals ?? []) {
    const tag = domain_tag.trim()
    if (!tag || !local.has(concept_id) || brain.has(concept_id) || merged.has(concept_id)) continue
    const existing = concepts.get(concept_id)
    if (existing) concepts.set(concept_id, { ...existing, domain_tag: tag })
  }

  // Resolve IDs before constructing bridges. Two drafts may map to the same brain node.
  const resolve = (key: string) => merged.get(key) ?? key
  const global_edges: Edge[] = []
  const edgeIds = new Map<string, string>()
  const signatures = new Map<string, Edge>()
  function addEdge(e: Edge) {
    const source = resolve(e.source)
    const target = resolve(e.target)
    if (source === target) {
      // A comparison can survive even when its two endpoints collapse into one.
      if (e.comparison_note) {
        const c = concepts.get(source)!
        concepts.set(source, { ...c, notes: [c.notes, e.comparison_note].filter(Boolean).join('\n\n') })
      }
      return
    }
    const signature = JSON.stringify([source, target, e.relation_type, e.label, e.comparison_note])
    let existing = signatures.get(signature)
    if (!existing) {
      existing = { ...e, source, target }
      signatures.set(signature, existing)
      global_edges.push(existing)
    } else if (e.priority !== 'secondary' && existing.priority === 'secondary') {
      // The legacy default is core. A duplicate must never lower its priority.
      existing.priority = 'core'
    }
    edgeIds.set(e.id, existing.id)
  }
  for (const e of ws.global_edges) addEdge(e)
  for (const { source, target, label } of approved.cross_links) {
    if (local.has(source) && brain.has(target)) {
      addEdge({ id: uid(), source, target, label, relation_type: 'cross' })
    }
  }

  const canvases = ws.canvases.map((c) => {
    const refs = new Map<string, NodeRef>()
    for (const r of c.node_refs) {
      const key = resolve(r.concept_id)
      if (!refs.has(key) || key === r.concept_id) {
        // Merging a backup can leave the same draft in two canvases. Promote
        // every reference so unlinking this canvas cannot hide it from the brain.
        const status = local.has(r.concept_id) || brain.has(key) ? 'synced' : r.status
        refs.set(key, { ...r, concept_id: key, status })
      }
    }
    const edges = c.edge_ids.flatMap((key) => edgeIds.get(key) ?? [])
    return {
      ...c,
      ...remapChat(c, resolve),
      ...remapReview(c, resolve),
      node_refs: [...refs.values()],
      edge_ids: [...new Set(edges)],
    }
  })
  const next = { ...ws, global_concepts: [...concepts.values()], global_edges, canvases, brain_positions }
  if (ws.brain_review_session?.node_ids.some((id) => merged.has(id))) {
    next.brain_review_session = remapReviewSession(ws.brain_review_session, undefined, resolve)
  }
  return next
}

const masteryNames: Record<Mastery, string> = {
  unlearned: '未学习',
  weak: '薄弱',
  vague: '模糊',
  mastered: '已掌握',
}

export function toMarkdown(ws: Workspace, canvasId?: string): string {
  const current = ws.canvases.find((c) => c.canvas_id === canvasId)
  if (canvasId && !current) throw new Error('找不到要导出的画布')
  const titles = new Map(ws.canvases.map((c) => [c.canvas_id, c.title]))
  const concepts = new Map(ws.global_concepts.map((c) => [c.id, c]))
  const selected = new Map(
    current
      ? current.node_refs.map((r) => [r.concept_id, r.status] as const)
      : brainIds(ws).map((key) => [key, 'synced'] as const),
  )
  const lines = ['# ' + (current?.title ?? '知识大脑')]
  for (const [key, status] of selected) {
    const c = concepts.get(key)!
    const sources = c.source_canvas_ids.map((source) => titles.get(source)).filter(Boolean)
    lines.push(
      '## ' + c.title,
      [c.domain_tag, masteryNames[c.mastery], status === 'draft' ? '草稿' : '已入脑']
        .filter(Boolean)
        .join(' · '),
      c.summary,
    )
    if (sources.length) lines.push('**来源画布** ' + sources.join('、'))
    if (c.notes) lines.push('### 笔记', c.notes)
    c.analogies.forEach((a, index) => {
      lines.push('### 类比 ' + (index + 1), a.analogy)
      if (a.counterexample) lines.push('**反例** ' + a.counterexample)
    })
    c.socratic_logs.forEach((q, index) => {
      lines.push('### 苏格拉底自测 ' + (index + 1), q.question)
      if (q.answer) lines.push('**回答** ' + q.answer)
      if (q.feedback) lines.push('**反馈** ' + q.feedback)
      if (q.suggested_mastery) lines.push('**建议掌握度** ' + masteryNames[q.suggested_mastery])
    })
  }

  const edgeIds = current && new Set(current.edge_ids)
  const edges = ws.global_edges.filter((e) =>
    edgeIds ? edgeIds.has(e.id) : selected.has(e.source) && selected.has(e.target),
  )
  if (edges.length) lines.push('## 概念关系')
  for (const e of edges) {
    lines.push(
      '### ' + concepts.get(e.source)!.title + ' → ' + concepts.get(e.target)!.title,
      (e.relation_type === 'cross' ? '跨画布 · ' : '') + e.label,
    )
    if (e.comparison_note) lines.push(e.comparison_note)
  }
  return lines.join('\n\n') + '\n'
}

// Keep both versions of a conflicting record. Stable suffixes also make a second
// import of the same file idempotent, including references to renamed records.
function importedId<T>(
  original: string,
  records: Map<string, T>,
  reserved: Set<string>,
  matches: (record: T) => boolean,
) {
  for (let i = 0; ; i++) {
    const candidate = i ? original + '__import_' + i : original
    if (i && reserved.has(candidate)) continue
    const record = records.get(candidate)
    if (!record || matches(record)) return candidate
  }
}

// Schema parsing orders fixed fields. Dictionaries may arrive in any order,
// and the backend supplies some optional defaults even for legacy snapshots.
function canonical(record: unknown) {
  return JSON.stringify(record, (key, value) => {
    if (key === 'chat_messages' && Array.isArray(value) && !value.length) return undefined
    if (key === 'priority' && value === 'core') return undefined
    if (value === null && ['source_chat_ref', 'review_session', 'brain_review_session'].includes(key))
      return undefined
    if ((key === 'initial_mastery' || key === 'brain_positions') && value && typeof value === 'object')
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((id) => [id, value[id]]),
      )
    return value
  })
}
const same = (left: unknown, right: unknown) => canonical(left) === canonical(right)

export function identical(a: Workspace, b: Workspace) {
  return same(workspace.parse(a), workspace.parse(b))
}

export function mergeWorkspaces(current: Workspace, incoming: Workspace): Workspace {
  const a = workspace.parse(current)
  const b = workspace.parse(incoming)
  const concepts = new Map(a.global_concepts.map((c) => [c.id, c]))
  const edges = new Map(a.global_edges.map((e) => [e.id, e]))
  const canvases = new Map(a.canvases.map((c) => [c.canvas_id, c]))
  const brain_positions = { ...a.brain_positions }
  const existingBrain = new Set(brainIds(a)),
    incomingBrain = new Set(brainIds(b))
  const conceptIds = new Map<string, string>()
  const added = new Set<string>()
  const reservedCanvases = new Set(b.canvases.map((c) => c.canvas_id))
  const reservedConcepts = new Set(b.global_concepts.map((c) => c.id))
  for (const c of b.global_concepts) {
    const position = b.brain_positions[c.id]
    const id = importedId(c.id, concepts, reservedConcepts, (known) => {
      // A previous import may have renamed the source canvas together with
      // the concept. Compare the same message and excerpt under that alias.
      const destination = known.source_chat_ref?.canvas_id
      const source = c.source_chat_ref
      const moved =
        source &&
        destination &&
        !reservedCanvases.has(destination) &&
        destination.startsWith(source.canvas_id + '__import_')
      return (
        incomingBrain.has(c.id) === existingBrain.has(known.id) &&
        (!position || !brain_positions[known.id] || same(brain_positions[known.id], position)) &&
        same(known, {
          ...c,
          id: known.id,
          source_canvas_ids: known.source_canvas_ids,
          source_chat_ref: moved ? { ...source, canvas_id: destination } : source,
        })
      )
    })
    conceptIds.set(c.id, id)
    if (!concepts.has(id)) {
      concepts.set(id, { ...c, id, source_canvas_ids: [] })
      added.add(id)
    }
    if (position) brain_positions[id] = position
  }
  const edgeIds = new Map<string, string>()
  const reservedEdges = new Set(b.global_edges.map((e) => e.id))
  for (const e of b.global_edges) {
    const remapped = { ...e, source: conceptIds.get(e.source)!, target: conceptIds.get(e.target)! }
    const id = importedId(e.id, edges, reservedEdges, (known) => same(known, { ...remapped, id: known.id }))
    edgeIds.set(e.id, id)
    edges.set(id, { ...remapped, id })
  }
  const canvasIds = new Map<string, string>()
  for (const c of b.canvases) {
    const remapped = {
      ...c,
      ...remapChat(c, (id) => conceptIds.get(id) ?? id),
      ...remapReview(c, (id) => conceptIds.get(id) ?? id),
      node_refs: c.node_refs.map((r) => ({ ...r, concept_id: conceptIds.get(r.concept_id)! })),
      edge_ids: c.edge_ids.map((key) => edgeIds.get(key)!),
    }
    const canvas_id = importedId(c.canvas_id, canvases, reservedCanvases, (known) =>
      same(known, { ...remapped, canvas_id: known.canvas_id }),
    )
    canvasIds.set(c.canvas_id, canvas_id)
    canvases.set(canvas_id, { ...remapped, canvas_id })
  }
  for (const c of b.global_concepts) {
    const known = concepts.get(conceptIds.get(c.id)!)!
    if (added.has(known.id) && known.source_chat_ref) {
      const ref = known.source_chat_ref
      known.source_chat_ref = { ...ref, canvas_id: canvasIds.get(ref.canvas_id) ?? ref.canvas_id }
    }
    known.source_canvas_ids = [
      ...new Set([...known.source_canvas_ids, ...c.source_canvas_ids.map((key) => canvasIds.get(key)!)]),
    ]
  }
  const result: Workspace = {
    ...a,
    global_concepts: [...concepts.values()],
    global_edges: [...edges.values()],
    canvases: [...canvases.values()],
    brain_positions,
  }
  if (!a.brain_review_session && b.brain_review_session) {
    const importedBrain = new Set([...incomingBrain].map((id) => conceptIds.get(id)!))
    const session = remapReviewSession(
      b.brain_review_session,
      importedBrain,
      (id) => conceptIds.get(id) ?? id,
    )
    if (session.node_ids.length) result.brain_review_session = session
  }
  return same(a, result) ? current : result
}
