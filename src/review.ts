import type { Step } from './api'
import { remapReviewSession, uid, type Concept, type Mastery, type ReviewSession } from './model'

export const masteryRank: Record<Mastery, number> = {
  unlearned: 0,
  weak: 1,
  vague: 2,
  mastered: 3,
}

export function normalizeReviewSession(session: ReviewSession): ReviewSession {
  return remapReviewSession(session)
}

export function createReviewSession(
  steps: Step[],
  concepts: Map<string, Concept>,
  startIndex = 0,
  completed: string[] = [],
): ReviewSession | null {
  const seen = new Set<string>()
  const validSteps: Step[] = []
  for (const step of steps) {
    if (!step?.concept_id || seen.has(step.concept_id) || !concepts.has(step.concept_id)) continue
    seen.add(step.concept_id)
    validSteps.push(step)
  }
  if (!validSteps.length) return null
  const node_ids = validSteps.map((s) => s.concept_id)
  const initial_mastery: Record<string, Mastery> = {}
  for (const id of node_ids) {
    initial_mastery[id] = concepts.get(id)!.mastery
  }
  return normalizeReviewSession({
    plan_id: uid(),
    node_ids,
    steps: validSteps,
    current_index: startIndex,
    completed_node_ids: completed,
    initial_mastery,
    status: 'active',
  })
}

export function sanitizeReviewSession(
  session: ReviewSession | null | undefined,
  validIds: Set<string>,
): { session: ReviewSession | null; removedCount: number } {
  if (!session) return { session: null, removedCount: 0 }
  const clean = remapReviewSession(session, validIds)
  return {
    removedCount: session.node_ids.length - clean.node_ids.length,
    session: clean.node_ids.length ? clean : null,
  }
}

export function hasResumableSession(
  session: ReviewSession | null | undefined,
  validIds: Set<string>,
): { completed: number; total: number; session: ReviewSession } | null {
  const { session: clean } = sanitizeReviewSession(session, validIds)
  if (!clean || clean.status !== 'active') return null
  return {
    completed: clean.completed_node_ids.length,
    total: clean.node_ids.length,
    session: clean,
  }
}

export function samePlanOrder(session: ReviewSession | null | undefined, steps: Step[]): boolean {
  if (!session || !steps.length || session.node_ids.length !== steps.length) return false
  return steps.every((s, i) => session.node_ids[i] === s.concept_id)
}

export function advanceReviewStep(session: ReviewSession, validIds: Set<string>): ReviewSession | null {
  const { session: clean } = sanitizeReviewSession(session, validIds)
  if (!clean || clean.status === 'completed') return clean
  const currentId = clean.node_ids[clean.current_index]
  // If the current concept vanished while this action was pending, only move
  // the cursor. Never mark its replacement reviewed on the user's behalf.
  if (currentId !== session.node_ids[session.current_index]) return clean
  const done = new Set(clean.completed_node_ids).add(currentId)
  const next = clean.node_ids.findIndex((id, i) => i > clean.current_index && !done.has(id))
  const pending = next >= 0 ? next : clean.node_ids.findIndex((id) => !done.has(id))
  return {
    ...clean,
    completed_node_ids: [...done],
    current_index: pending < 0 ? clean.current_index : pending,
    status: pending < 0 ? 'completed' : 'active',
  }
}

export function jumpToReviewStep(session: ReviewSession, index: number): ReviewSession {
  const clean = normalizeReviewSession(session)
  const clamped = Number.isFinite(index)
    ? Math.max(0, Math.min(Math.trunc(index), clean.node_ids.length - 1))
    : 0
  return {
    ...clean,
    current_index: clamped,
    completed_node_ids:
      clean.status === 'completed'
        ? clean.completed_node_ids.filter((id) => id !== clean.node_ids[clamped])
        : clean.completed_node_ids,
    status: 'active',
  }
}

export type ReviewRow = {
  concept: Concept
  initial: Mastery
  current: Mastery
  delta: number
  completed: boolean
}

export type ReviewSummaryData = {
  total: number
  completedCount: number
  masteredCount: number
  improved: ReviewRow[]
  declined: ReviewRow[]
  remainingWeak: Concept[]
  rows: ReviewRow[]
}

export function summarizeReview(session: ReviewSession, concepts: Map<string, Concept>): ReviewSummaryData {
  const completed = new Set(session.completed_node_ids)
  const rows: ReviewRow[] = []
  for (const id of session.node_ids) {
    const concept = concepts.get(id)
    if (!concept) continue
    const initial = session.initial_mastery[id] ?? concept.mastery
    const current = concept.mastery
    rows.push({
      concept,
      initial,
      current,
      delta: masteryRank[current] - masteryRank[initial],
      completed: completed.has(id),
    })
  }
  return {
    total: rows.length,
    completedCount: rows.filter((r) => r.completed).length,
    masteredCount: rows.filter((r) => r.current === 'mastered').length,
    improved: rows.filter((r) => r.delta > 0),
    declined: rows.filter((r) => r.delta < 0),
    remainingWeak: rows.filter((r) => r.current === 'weak' || r.current === 'vague').map((r) => r.concept),
    rows,
  }
}
