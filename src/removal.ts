import { brainIds, remapReviewSession, type Canvas, type Workspace } from './model'

export function removalLabel(drafts: number, total: number) {
  if (!drafts) return '移出画布（保留大脑记录）'
  if (drafts === total) return '删除草稿'
  return '移出已入脑概念并删除草稿'
}

function restorePlan(canvas: Canvas, original: Canvas, missing: Set<string>, included: Set<string>) {
  const before = original.review_session
  const now = canvas.review_session
  if (!before?.node_ids.some((id) => missing.has(id))) return {}
  const after = remapReviewSession(before, new Set(canvas.node_refs.map((r) => r.concept_id)))
  if (JSON.stringify(now ?? null) === JSON.stringify(after.node_ids.length ? after : null))
    return { review_session: remapReviewSession(before, included) }
  if (!now || now.plan_id !== before.plan_id) return {}

  // Same plan, but the learner progressed during the undo window.
  const node_ids = [...new Set([...before.node_ids, ...now.node_ids])]
  return {
    review_session: remapReviewSession(
      {
        ...now,
        node_ids,
        current_index: node_ids.indexOf(now.node_ids[now.current_index]),
        completed_node_ids: [
          ...now.completed_node_ids,
          ...before.completed_node_ids.filter((id) => missing.has(id)),
        ],
        initial_mastery: { ...before.initial_mastery, ...now.initial_mastery },
        steps: [...before.steps.filter((step) => missing.has(step.concept_id)), ...now.steps],
      },
      included,
    ),
  }
}

// The quick undo must not roll back a different change made during the five seconds.
export function restoreRemoved(current: Workspace, previous: Workspace, canvasId: string, ids: string[]) {
  const canvas = current.canvases.find((c) => c.canvas_id === canvasId)
  const original = previous.canvases.find((c) => c.canvas_id === canvasId)
  if (!canvas || !original) return current
  const requested = new Set(ids)
  const visible = new Set(canvas.node_refs.map((r) => r.concept_id))
  const known = new Set(current.global_concepts.map((c) => c.id))
  const synced = new Set(brainIds(current))
  const shared = new Set(
    previous.canvases.filter((c) => c !== original).flatMap((c) => c.node_refs.map((r) => r.concept_id)),
  )
  // Only private drafts were deleted by unlink. A synced concept that has
  // since been deleted from the brain must stay deleted.
  const restoredRefs = original.node_refs
    .filter(
      (r) =>
        requested.has(r.concept_id) &&
        !visible.has(r.concept_id) &&
        (known.has(r.concept_id) || (r.status === 'draft' && !shared.has(r.concept_id))),
    )
    .map((r) => (synced.has(r.concept_id) ? { ...r, status: 'synced' as const } : r))
  const missing = new Set(restoredRefs.map((r) => r.concept_id))
  if (!missing.size) return current
  const canvases = new Set(current.canvases.map((c) => c.canvas_id))
  const additions = previous.global_concepts
    .filter((c) => missing.has(c.id) && !known.has(c.id))
    .map((c) => ({ ...c, source_canvas_ids: c.source_canvas_ids.filter((id) => canvases.has(id)) }))
  const concepts = [...current.global_concepts, ...additions]
  const available = new Set(concepts.map((c) => c.id))
  const refs = [...canvas.node_refs, ...restoredRefs]
  const included = new Set(refs.map((r) => r.concept_id))
  const discarded = new Set(additions.map((c) => c.id))
  const brain_positions = { ...current.brain_positions }
  for (const id of discarded) {
    if (previous.brain_positions[id]) brain_positions[id] = previous.brain_positions[id]
  }
  const edges = previous.global_edges.filter(
    (e) =>
      (discarded.has(e.source) || discarded.has(e.target)) &&
      available.has(e.source) &&
      available.has(e.target),
  )
  const existing = new Set(current.global_edges.map((e) => e.id))
  const global_edges = [...current.global_edges, ...edges.filter((e) => !existing.has(e.id))]
  const previousIds = new Set(original.edge_ids)
  const restored = global_edges.filter(
    (e) =>
      previousIds.has(e.id) &&
      (missing.has(e.source) || missing.has(e.target)) &&
      included.has(e.source) &&
      included.has(e.target),
  )
  return {
    ...current,
    brain_positions,
    global_concepts: concepts,
    global_edges,
    canvases: current.canvases.map((c) =>
      c !== canvas
        ? c
        : {
            ...c,
            ...restorePlan(canvas, original, missing, included),
            node_refs: refs,
            edge_ids: [...new Set([...c.edge_ids, ...restored.map((e) => e.id)])],
          },
    ),
  }
}
