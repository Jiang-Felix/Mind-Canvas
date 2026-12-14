import { describe, expect, it } from 'vitest'
import {
  consolidate,
  deleteFromBrain,
  mergeWorkspaces,
  parseWorkspace,
  unlink,
  type Concept,
  type Workspace,
} from './model'
import {
  advanceReviewStep,
  createReviewSession,
  hasResumableSession,
  jumpToReviewStep,
  sanitizeReviewSession,
  summarizeReview,
} from './review'
import { example } from './seed'

const conceptMap = (ws: Workspace = example) => new Map(ws.global_concepts.map((c) => [c.id, c]))

const sampleSteps = [
  { concept_id: 'mqa', reason: '先补薄弱点，比较共享键值。', priority: 1 },
  { concept_id: 'kv', reason: '梳理历史键值复用边界。', priority: 2 },
  { concept_id: 'ar', reason: '合上笔记复述自回归生成。', priority: 4 },
]

describe('review_session lifecycle', () => {
  it('wraps around skipped steps and settles only after every remaining step has been reviewed', () => {
    const visible = new Set(['mqa', 'kv', 'ar'])
    const initial = createReviewSession(sampleSteps, conceptMap(), 2, ['kv'])!
    const wrapped = advanceReviewStep(initial, visible)!
    expect(wrapped).toMatchObject({ current_index: 0, status: 'active', completed_node_ids: ['kv', 'ar'] })
    const done = advanceReviewStep(wrapped, visible)!
    expect(done).toMatchObject({
      current_index: 0,
      status: 'completed',
      completed_node_ids: ['kv', 'ar', 'mqa'],
    })
    expect(advanceReviewStep(done, visible)).toEqual(done)
    const reopened = jumpToReviewStep(done, 1)
    expect(reopened).toMatchObject({ current_index: 1, status: 'active', completed_node_ids: ['ar', 'mqa'] })
    expect(advanceReviewStep(reopened, visible)!.status).toBe('completed')
    const revisiting = jumpToReviewStep(wrapped, 1)
    expect(advanceReviewStep(revisiting, visible)).toEqual(wrapped)
    expect(createReviewSession(sampleSteps, conceptMap(), 0, [...visible])!.status).toBe('completed')
  })

  it('recovers a prematurely completed legacy plan and never credits a deleted step to its successor', () => {
    const session = createReviewSession(sampleSteps, conceptMap(), 2, ['ar'])!
    const visible = new Set(session.node_ids)
    const legacy = hasResumableSession({ ...session, status: 'completed' }, visible)!
    expect(legacy.session).toMatchObject({ current_index: 0, status: 'active' })
    const stale = jumpToReviewStep(session, 1)
    const next = advanceReviewStep(stale, new Set(['mqa', 'ar']))!
    expect(next).toMatchObject({ current_index: 0, status: 'active', completed_node_ids: ['ar'] })
    expect(jumpToReviewStep(stale, NaN).current_index).toBe(0)
    expect(createReviewSession(sampleSteps, conceptMap(), NaN)!.current_index).toBe(0)
  })

  it('prunes only the unlinked canvas and cleans every affected plan when deleting from the brain', () => {
    const ws = structuredClone(example)
    const steps = [...sampleSteps, { concept_id: 'attention', priority: 1, reason: '注意力' }]
    ws.canvases[0].review_session = createReviewSession(steps, conceptMap(), 1, ['mqa', 'attention'])!
    ws.canvases[1].review_session = createReviewSession(steps.slice(-1), conceptMap())!
    const local = unlink(ws, 'inference', ['mqa', 'kv'])
    expect(local.canvases[0].review_session).toMatchObject({
      node_ids: ['ar', 'attention'],
      steps: steps.slice(2),
      current_index: 0,
      completed_node_ids: ['attention'],
      initial_mastery: { ar: 'mastered', attention: 'mastered' },
    })
    expect(local.canvases[0].review_session!.initial_mastery).not.toHaveProperty('kv')
    expect(local.canvases[1]).toEqual(ws.canvases[1])
    expect(deleteFromBrain(ws, ['mqa', 'bogus'])).toBe(ws)
    const global = deleteFromBrain(local, ['attention'])
    expect(global.canvases[0].review_session!.node_ids).toEqual(['ar'])
    expect(global.canvases[1].review_session).toBeNull()
    expect(unlink(local, 'inference', ['ar']).canvases[0].review_session!.status).toBe('completed')
    expect(ws.canvases[0].review_session!.node_ids).toHaveLength(4)
    expect(parseWorkspace(JSON.stringify(global))).toEqual(global)
  })

  it('retains the target step, baseline and cursor when two concept IDs coalesce', () => {
    const ws = structuredClone(example)
    ws.canvases[0].review_session = createReviewSession(sampleSteps, conceptMap(), 1, ['mqa'])!
    const next = consolidate(ws, 'inference', {
      merge_proposals: [{ source: 'mqa', target: 'kv', reason: '合并' }],
      cross_links: [],
    })
    const review = next.canvases[0].review_session!
    expect(review.node_ids).toEqual(['kv', 'ar'])
    expect(review.current_index).toBe(0)
    expect(review.steps).toEqual(sampleSteps.slice(1))
    expect(review.initial_mastery).toEqual({ kv: 'vague', ar: 'mastered' })
    expect(review.completed_node_ids).toEqual(['kv'])
  })

  it('remaps conflicting review references once and recognizes exact backup reimports', () => {
    const ws = structuredClone(example)
    ws.canvases[0].review_session = createReviewSession(sampleSteps, conceptMap(), 1, ['kv'])!
    const incoming = structuredClone(ws)
    incoming.canvases[0].review_session!.initial_mastery = { kv: 'vague', ar: 'mastered', mqa: 'weak' }
    expect(mergeWorkspaces(ws, incoming)).toBe(ws)
    incoming.global_concepts.find((c) => c.id === 'kv')!.notes = '归档记录'
    const combined = mergeWorkspaces(ws, incoming)
    const renamed = combined.global_concepts.find((c) => c.notes === '归档记录')!.id
    const session = combined.canvases.at(-1)!.review_session!
    expect(renamed).not.toBe('kv')
    expect(session.node_ids).toEqual(['mqa', renamed, 'ar'])
    expect(session.steps[session.current_index].concept_id).toBe(renamed)
    expect(session.completed_node_ids).toEqual([renamed])
    expect(session.initial_mastery).toEqual({ mqa: 'weak', [renamed]: 'vague', ar: 'mastered' })
    expect(mergeWorkspaces(combined, incoming)).toBe(combined)
  })

  it('reads old nullable session fields with the same defaults as the server', () => {
    const ws = JSON.parse(JSON.stringify(example))
    const session = {
      plan_id: 'legacy',
      node_ids: ['kv', 'ar'],
      steps: null,
      current_index: null,
      initial_mastery: null,
      status: null,
      completed_node_ids: null,
    }
    ws.canvases[0].review_session = session
    const read = () => parseWorkspace(JSON.stringify(ws)).canvases[0].review_session!
    expect(read()).toMatchObject({
      steps: [],
      current_index: 0,
      initial_mastery: {},
      status: 'idle',
      completed_node_ids: [],
    })
    ws.canvases[0].review_session.steps = [
      { concept_id: 'kv', reason: null, priority: null },
      { concept_id: 'ar', priority: 9 },
    ]
    expect(read().steps).toEqual([
      { concept_id: 'kv', reason: '', priority: 2 },
      { concept_id: 'ar', reason: '', priority: 4 },
    ])
    ws.canvases[0].review_session.steps[1].priority = '3'
    expect(() => read()).toThrow('priority')
  })

  it('preserves brain progress independently of canvas edits, and prunes only permanently deleted concepts', () => {
    const ws = structuredClone(example)
    const initial = createReviewSession(sampleSteps.slice(1), conceptMap(), 0)!
    ws.brain_review_session = initial
    const local = unlink(ws, 'inference', ['kv'])
    expect(local.brain_review_session).toBe(initial)
    const synced = consolidate(local, 'inference', { merge_proposals: [], cross_links: [] })
    expect(synced.brain_review_session).toEqual(initial)
    const removed = deleteFromBrain(synced, ['kv'])
    expect(removed.brain_review_session).toMatchObject({
      node_ids: ['ar'],
      steps: sampleSteps.slice(-1),
      current_index: 0,
      initial_mastery: { ar: 'mastered' },
    })
    expect(deleteFromBrain(removed, ['ar']).brain_review_session).toBeNull()
    expect(parseWorkspace(JSON.stringify(removed))).toEqual(removed)
    expect(unlink(example, 'inference', ['kv'])).not.toHaveProperty('brain_review_session')
    expect(parseWorkspace(JSON.stringify(example))).not.toHaveProperty('brain_review_session')
  })

  it('imports brain progress only when absent and remaps it onto the imported concepts', () => {
    const incoming = structuredClone(example)
    incoming.global_concepts.find((c) => c.id === 'kv')!.notes = '备份中的概念'
    incoming.brain_review_session = createReviewSession(sampleSteps.slice(1), conceptMap(), 1, ['kv'])!
    const merged = mergeWorkspaces(example, incoming)
    const renamed = merged.global_concepts.find((c) => c.notes === '备份中的概念')!.id
    expect(merged.brain_review_session).toMatchObject({
      node_ids: [renamed, 'ar'],
      completed_node_ids: [renamed],
      current_index: 1,
      initial_mastery: { [renamed]: 'vague', ar: 'mastered' },
    })
    expect(merged.brain_review_session!.steps[0].concept_id).toBe(renamed)
    expect(mergeWorkspaces(merged, incoming)).toBe(merged)
    const current = {
      ...example,
      brain_review_session: createReviewSession(sampleSteps.slice(2), conceptMap()),
    }
    expect(mergeWorkspaces(current, incoming).brain_review_session).toEqual(current.brain_review_session)
  })

  it('creates a session with initial mastery snapshot and advances independently of mastery', () => {
    const concepts = conceptMap()
    const visible = new Set(['mqa', 'kv', 'ar'])
    const session = createReviewSession(sampleSteps, concepts, 0)!
    expect(session.status).toBe('active')
    expect(session.node_ids).toEqual(['mqa', 'kv', 'ar'])
    expect(session.current_index).toBe(0)
    expect(session.completed_node_ids).toEqual([])
    expect(session.initial_mastery).toEqual({ mqa: 'weak', kv: 'vague', ar: 'mastered' })

    // Even though mqa remains weak, completing step 0 marks it reviewed and moves to step 1.
    const step1 = advanceReviewStep(session, visible)!
    expect(step1.completed_node_ids).toEqual(['mqa'])
    expect(step1.current_index).toBe(1)
    expect(step1.status).toBe('active')

    const step2 = advanceReviewStep(step1, visible)!
    expect(step2.completed_node_ids).toEqual(['mqa', 'kv'])
    expect(step2.current_index).toBe(2)
    expect(step2.status).toBe('active')

    const done = advanceReviewStep(step2, visible)!
    expect(done.completed_node_ids).toEqual(['mqa', 'kv', 'ar'])
    expect(done.status).toBe('completed')
    expect(hasResumableSession(done, visible)).toBeNull()
  })

  it('filters deleted nodes, preserves current node position, and safely nulls empty sessions', () => {
    const concepts = conceptMap()
    const session = createReviewSession(sampleSteps, concepts, 1, ['mqa'])!
    // Delete the already-completed node 'mqa' before current index 1 ('kv')
    const { session: trimmed, removedCount } = sanitizeReviewSession(session, new Set(['kv', 'ar']))
    expect(removedCount).toBe(1)
    expect(trimmed).not.toBeNull()
    expect(trimmed!.node_ids).toEqual(['kv', 'ar'])
    expect(trimmed!.completed_node_ids).toEqual([])
    expect(trimmed!.current_index).toBe(0) // still pointing at 'kv'

    // Delete the current node ('kv'), leaving only 'ar'
    const { session: single } = sanitizeReviewSession(trimmed, new Set(['ar']))
    expect(single!.node_ids).toEqual(['ar'])
    expect(single!.current_index).toBe(0)

    // Delete all nodes -> safe null fallback
    const empty = sanitizeReviewSession(session, new Set(['other']))
    expect(empty.session).toBeNull()
    expect(empty.removedCount).toBe(3)
    expect(hasResumableSession(session, new Set(['other']))).toBeNull()
  })

  it('computes accurate completion summary comparing initial_mastery against updated mastery', () => {
    const ws = structuredClone(example)
    const session = createReviewSession(sampleSteps, conceptMap(ws), 0, ['mqa', 'kv', 'ar'])!
    // Learner improves mqa (weak -> mastered), keeps kv (vague), realizes ar needs work (mastered -> weak)
    const updated = new Map<string, Concept>(
      ws.global_concepts.map((c) => {
        if (c.id === 'mqa') return [c.id, { ...c, mastery: 'mastered' }]
        if (c.id === 'ar') return [c.id, { ...c, mastery: 'weak' }]
        return [c.id, c]
      }),
    )
    const summary = summarizeReview(session, updated)
    expect(summary.total).toBe(3)
    expect(summary.completedCount).toBe(3)
    expect(summary.masteredCount).toBe(1)
    expect(summary.improved.map((r) => r.concept.id)).toEqual(['mqa'])
    expect(summary.declined.map((r) => r.concept.id)).toEqual(['ar'])
    expect(summary.remainingWeak.map((c) => c.id)).toEqual(['kv', 'ar'])
  })

  it('jumps cleanly and round-trips review_session through workspace schema and consolidation', () => {
    const ws = structuredClone(example)
    const session = jumpToReviewStep(createReviewSession(sampleSteps, conceptMap(ws))!, 2)
    expect(session.current_index).toBe(2)
    ws.canvases[0].review_session = session
    expect(parseWorkspace(JSON.stringify(ws))).toEqual(ws)

    // Consolidating draft 'mqa' into brain concept 'kv' remaps and deduplicates review_session IDs.
    const merged = consolidate(ws, 'inference', {
      merge_proposals: [{ source: 'mqa', target: 'kv', reason: '合并测试' }],
      cross_links: [],
    })
    expect(merged.canvases[0].review_session?.node_ids).toEqual(['kv', 'ar'])
    expect(parseWorkspace(JSON.stringify(merged))).toEqual(merged)
  })

  it('strips extra fields and normalizes step priority and reason for backend strict schema', () => {
    const concepts = conceptMap()
    const noisySteps = [
      { concept_id: 'mqa', reason: undefined as unknown as string, priority: 9, extraField: 'drop-me' },
      { concept_id: 'kv', reason: '梳理 $O(n)$ 复杂度', priority: 0 },
    ] as unknown as typeof sampleSteps
    const session = createReviewSession(noisySteps, concepts)!
    expect(session.steps).toEqual([
      { concept_id: 'mqa', reason: '', priority: 4 },
      { concept_id: 'kv', reason: '梳理 $O(n)$ 复杂度', priority: 1 },
    ])
    expect(Object.keys(session).sort()).toEqual([
      'completed_node_ids',
      'current_index',
      'initial_mastery',
      'node_ids',
      'plan_id',
      'status',
      'steps',
    ])
  })
})
