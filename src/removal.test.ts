import { test, expect } from 'vitest'
import { restoreRemoved, removalLabel } from './removal'
import { consolidate, deleteFromBrain, mergeWorkspaces, unlink, parseWorkspace } from './model'
import { advanceReviewStep, createReviewSession } from './review'
import { example } from './seed'

test('draft quick-undo restores notes and edges without undoing intervening changes', () => {
  const after = unlink(example, 'inference', ['mqa'])
  const changed = {
    ...after,
    global_concepts: after.global_concepts.map((c) => ({ ...c, notes: '刚写的笔记' })),
  }
  const undo = restoreRemoved(changed, example, 'inference', ['mqa'])
  expect(parseWorkspace(JSON.stringify(undo))).toEqual(undo)
  expect(undo.global_concepts.find((c) => c.id === 'ar')?.notes).toBe('刚写的笔记')
  expect(undo.global_concepts.find((c) => c.id === 'mqa')?.analogies).toHaveLength(1)
  expect(undo.global_edges).toHaveLength(example.global_edges.length)
  expect(removalLabel(0, 1)).toContain('保留大脑记录')
  expect(removalLabel(1, 1)).toBe('删除草稿')
  expect(removalLabel(1, 2)).toContain('删除草稿')
})

test('quick undo restores the original plan while respecting later review progress or a replacement plan', () => {
  const ws = structuredClone(example)
  const steps = ['mqa', 'ar', 'kv'].map((concept_id) => ({ concept_id, reason: '测试', priority: 2 }))
  const concepts = new Map(ws.global_concepts.map((c) => [c.id, c]))
  const before = createReviewSession(steps, concepts)!
  ws.canvases[0].review_session = before
  const after = unlink(ws, 'inference', ['mqa'])
  const restore = () => restoreRemoved(after, ws, 'inference', ['mqa']).canvases[0].review_session
  expect(restore()).toEqual(before)
  after.canvases[0].review_session = advanceReviewStep(
    after.canvases[0].review_session!,
    new Set(['kv', 'ar']),
  )
  expect(restore()).toMatchObject({
    node_ids: ['mqa', 'ar', 'kv'],
    current_index: 2,
    completed_node_ids: ['ar'],
    initial_mastery: before.initial_mastery,
  })
  const replacement = createReviewSession(steps.slice(1), concepts)!
  after.canvases[0].review_session = replacement
  expect(restore()).toEqual(replacement)
})

test('undoing a mixed removal never resurrects a concept later deleted from the brain', () => {
  const ids = ['kv', 'mqa']
  const after = deleteFromBrain(unlink(example, 'inference', ids), ['kv'])
  const restored = restoreRemoved(after, example, 'inference', ids)
  expect(restored.global_concepts.some((c) => c.id === 'kv')).toBe(false)
  expect(restored.global_concepts.some((c) => c.id === 'mqa')).toBe(true)
  expect(parseWorkspace(JSON.stringify(restored))).toEqual(restored)
})

test('restoring a shared draft respects a later sync or merge in the other canvas', () => {
  const copy = structuredClone(example)
  copy.canvases[0].title = '另一张画布'
  const original = mergeWorkspaces(example, copy)
  const other = original.canvases.at(-1)!.canvas_id
  const after = unlink(original, 'inference', ['mqa'])
  const synced = consolidate(after, other, { cross_links: [], merge_proposals: [] })
  const restored = restoreRemoved(synced, original, 'inference', ['mqa'])
  expect(restored.canvases[0].node_refs.find((r) => r.concept_id === 'mqa')?.status).toBe('synced')
  const merged = consolidate(after, other, {
    merge_proposals: [{ source: 'mqa', target: 'kv', reason: '同义' }],
    cross_links: [],
  })
  expect(restoreRemoved(merged, original, 'inference', ['mqa'])).toBe(merged)
})
