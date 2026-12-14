import { useEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, type XYPosition } from '@xyflow/react'
import { api, type Step } from './api'
import { useAgents, type Operation } from './useAgents'
import { useChat } from './useChat'
import { useHistory } from './history'
import { useImportFeedback } from './useImportFeedback'
import {
  addGraph,
  appendGraph,
  brainIds,
  consolidate,
  deleteFromBrain,
  deriveCanvas,
  removeCanvas,
  uid,
  unlink,
  type Concept,
  type Edge,
  type Mastery,
  type Proposals,
  type ReviewSession,
  type SocraticLog,
  type SourceChatRef,
  type Workspace,
} from './model'
import { brainLayout, cardSize, layout } from './layout'
import { restoreRemoved } from './removal'
import {
  advanceReviewStep,
  createReviewSession,
  hasResumableSession,
  jumpToReviewStep,
  normalizeReviewSession,
  samePlanOrder,
  sanitizeReviewSession,
} from './review'

export const levels: Record<Mastery, string> = {
  unlearned: '未学习',
  weak: '薄弱',
  vague: '模糊',
  mastered: '已掌握',
}
export type Theme = 'light' | 'paper' | 'dark'
export type Tool = 'pointer' | 'hand' | 'select' | 'analogy' | 'ask'
export type Section = 'summary' | 'analogy' | 'ask' | 'notes' | 'relation' | 'plan'
type Field = {
  label: string
  value: string
  lines?: number
  optional?: boolean
  suggestions?: string[]
}
type Modal =
  | { type: 'import'; file?: File }
  | { type: 'help' | 'service' | 'drafts' }
  | { type: 'workspace'; incoming: Workspace }
  | { type: 'link'; source: string }
  | {
      type: 'confirm'
      title: string
      body: string
      action: string
      onOk: () => void
      tone: 'primary' | 'destructive'
    }
  | { type: 'edit'; title: string; fields: Field[]; save: (values: string[]) => void; hint?: string }
  | { type: 'merge'; proposals: Proposals }
export function pref(key: string) {
  try {
    return localStorage.getItem('mindcanvas.' + key)
  } catch {
    return null
  }
}
export function savePref(key: string, value: string) {
  try {
    localStorage.setItem('mindcanvas.' + key, value)
  } catch {
    /* workspace storage error is shown separately */
  }
}
export function useController() {
  const history = useHistory()
  const { ws, commit } = history
  const imports = useImportFeedback(ws)
  const flow = useReactFlow()
  const [theme, setTheme] = useState<Theme>(() =>
    pref('theme') === 'dark' ? 'dark' : pref('theme') === 'paper' ? 'paper' : 'light',
  )
  const [canvasId, setCanvasId] = useState(() => pref('canvas') || ws.canvases[0]?.canvas_id)
  const canvas = ws.canvases.find((c) => c.canvas_id === canvasId) ?? ws.canvases[0]
  const [brain, setBrain] = useState(false)
  const [filter, setFilter] = useState<'all' | 'weak' | 'cross'>('all')
  const [tool, setTool] = useState<Tool>('pointer')
  const [selected, setSelected] = useState<string[]>(() => (canvas?.canvas_id === 'inference' ? ['kv'] : []))
  const [focus, setFocus] = useState('')
  const [testHint, setHint] = useState('')
  const [relation, setRelation] = useState('')
  const [pending, setPending] = useState<{ source: string; target: string; x: number; y: number }>()
  const [open, setOpen] = useState(() => window.innerWidth >= 1000)
  const [mapOpen, setMapOpen] = useState(true)
  const [spacePan, setSpacePan] = useState(false)
  const [tab, setTab] = useState<'chat' | 'details' | 'logs'>('details')
  const [section, setSection] = useState<{ name: Section; at: number }>({ name: 'summary', at: 0 })
  const [modal, setModal] = useState<Modal>()
  const [toast, setToast] = useState('')
  const [restoring, setRestoring] = useState(false)
  const [removed, setRemoved] = useState<{
    previous: Workspace
    after: Workspace
    ids: string[]
    canvasId: string
    draftCount: number
  }>()
  useEffect(() => {
    if (!removed) return
    const timeout = window.setTimeout(() => setRemoved(undefined), 5000)
    return () => window.clearTimeout(timeout)
  }, [removed])
  useEffect(() => {
    if (modal) setToast('')
  }, [modal])
  const [plan, setPlan] = useState<Step[]>([])
  const [done, setDone] = useState<string[]>([])
  const [reviewMode, setReviewMode] = useState(false)
  const [reviewNote, setReviewNote] = useState<{ nodeId: string; text: string }>()
  const [reviewAutoFocus, setReviewAutoFocus] = useState(() => pref('reviewAutoFocus') !== 'false')
  const [reviewMaskMode, setReviewMaskMode] = useState(false)
  const [reviewRevealed, setReviewRevealed] = useState(false)
  const [reviewChatOpen, setReviewChatOpen] = useState(false)
  const [reviewTopoOpen, setReviewTopoOpen] = useState(false)
  const [fitKey, setFitKey] = useState(0)
  const timer = useRef<number>(0)
  function notify(text: string) {
    setToast(text)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), 4100)
  }
  const agents = useAgents(notify)
  const { busy, run, recordLog } = agents
  const lastLoggedIssue = useRef(0)
  useEffect(() => {
    const issue = history.syncIssue
    if (!issue || issue.id === lastLoggedIssue.current) return
    lastLoggedIssue.current = issue.id
    recordLog('工作区同步', issue.message, issue.detail)
  }, [history.syncIssue, recordLog])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    savePref('theme', theme)
  }, [theme])
  useEffect(() => {
    if (history.ready && canvas) savePref('canvas', canvas.canvas_id)
  }, [canvas, history.ready])
  const all = useMemo(() => new Map(ws.global_concepts.map((c) => [c.id, c])), [ws.global_concepts])
  const knownDomains = useMemo(
    () => [...new Set(ws.global_concepts.map((c) => c.domain_tag.trim()).filter(Boolean))],
    [ws.global_concepts],
  )
  const pool = useMemo(() => new Set(brainIds(ws)), [ws])
  const graph = useMemo(() => {
    const edgeIds = new Set(canvas?.edge_ids)
    const initial = brain ? [...pool] : (canvas?.node_refs.map((n) => n.concept_id) ?? [])
    const bridges = new Set(
      ws.global_edges.filter((e) => e.relation_type === 'cross').flatMap((e) => [e.source, e.target]),
    )
    const canvasCounts = new Map<string, number>()
    if (brain && filter === 'cross') {
      for (const c of ws.canvases) {
        for (const r of c.node_refs) {
          canvasCounts.set(r.concept_id, (canvasCounts.get(r.concept_id) ?? 0) + 1)
        }
      }
    }
    // A mastery change affects the editor filter, never membership of a running review.
    const reviewing = brain && reviewMode ? new Set(ws.brain_review_session?.node_ids) : null
    const ids = initial.filter((id) => {
      if (reviewing) return reviewing.has(id)
      const c = all.get(id)!
      return (
        !brain ||
        filter === 'all' ||
        (filter === 'weak'
          ? ['weak', 'vague'].includes(c.mastery)
          : bridges.has(id) || (canvasCounts.get(id) ?? 0) > 1)
      )
    })
    const visible = new Set(ids)
    const edges = ws.global_edges.filter(
      (e) => (brain || edgeIds.has(e.id)) && visible.has(e.source) && visible.has(e.target),
    )
    const concepts = ids.map((id) => all.get(id)!)
    const domains = brain ? Object.fromEntries(concepts.map((c) => [c.id, c.domain_tag])) : undefined
    const positions: Record<string, XYPosition> = brain
      ? brainLayout(ids, edges, domains!, ws.brain_positions)
      : Object.fromEntries((canvas?.node_refs ?? []).map((n) => [n.concept_id, { x: n.x, y: n.y }]))
    return { ids, visible, edges, concepts, domains, positions }
  }, [ws, brain, canvas, pool, all, filter, reviewMode])
  const { positions, ids, concepts, edges, domains, visible } = graph
  const rawReviewSession = brain ? ws.brain_review_session : canvas?.review_session
  const validReviewIds = brain ? pool : visible
  const sanitizedReview = useMemo(
    () => sanitizeReviewSession(rawReviewSession, validReviewIds),
    [rawReviewSession, validReviewIds],
  )
  const reviewSession = sanitizedReview.session
  const resumableReview = useMemo(
    () => hasResumableSession(rawReviewSession, validReviewIds),
    [rawReviewSession, validReviewIds],
  )
  const reviewCurrentId =
    reviewMode && reviewSession && reviewSession.status !== 'completed'
      ? reviewSession.node_ids[reviewSession.current_index]
      : undefined
  const selection = selected.filter((id) => visible.has(id))
  const current = selection.length === 1 ? all.get(selection[0]) : undefined
  useEffect(() => {
    savePref('reviewAutoFocus', String(reviewAutoFocus))
  }, [reviewAutoFocus])
  useEffect(() => {
    if (reviewMaskMode) setReviewRevealed(false)
  }, [reviewCurrentId, reviewMaskMode, reviewMode])
  useEffect(() => {
    if (!reviewMode) return
    if (!reviewSession) {
      setReviewMode(false)
      setReviewChatOpen(false)
      setReviewTopoOpen(false)
      notify('当前复习路径中的概念已全部移除，已退回编辑模式')
    }
  }, [reviewMode, reviewSession])
  useEffect(() => {
    if (focus && current?.id !== focus) setFocus('')
  }, [current?.id, focus])
  const drafts =
    canvas?.node_refs.filter((n) => n.status === 'draft').map((n) => all.get(n.concept_id)!) ?? []
  const unsynced = ws.canvases
    .map((c) => ({ canvas: c, count: c.node_refs.filter((n) => n.status === 'draft').length }))
    .filter((row) => row.count > 0)
  const fit = () => setFitKey((v) => v + 1)
  const zoomIn = () => void flow.zoomIn({ duration: 160 })
  const zoomOut = () => void flow.zoomOut({ duration: 160 })
  const zoomReset = () => void flow.zoomTo(1, { duration: 160 })
  function show(name: Section = 'summary') {
    setOpen(true)
    setTab('details')
    setSection({ name, at: Date.now() })
  }
  function select(id: string, name: Section = 'summary', reveal = true) {
    setSelected([id])
    if (reveal) show(name)
    else setSection({ name, at: Date.now() })
    setPending(undefined)
  }
  function clear() {
    setFocus('')
    setPending(undefined)
    setSelected([])
    setHint('')
    setRelation('')
    setTool('pointer')
  }
  function reset() {
    clear()
    imports.clear()
    setReviewNote(undefined)
    setReviewMode(false)
    setReviewChatOpen(false)
    setReviewTopoOpen(false)
    setPlan([])
    setDone([])
    setFilter('all')
    setSection({ name: 'summary', at: Date.now() })
    fit()
  }
  function switchTo(id?: string) {
    if (busy) {
      notify('请等待当前任务完成，或先取消任务')
      return
    }
    reset()
    setBrain(!id)
    if (id) setCanvasId(id)
    else if (tab === 'chat') setTab('details')
    if (window.innerWidth < 1000) setOpen(false)
  }
  function updateConcept(id: string, patch: Partial<Concept> | ((c: Concept) => Partial<Concept>)) {
    commit((w) => {
      const current = w.global_concepts.find((c) => c.id === id)
      if (!current) return w
      const changes = typeof patch === 'function' ? patch(current) : patch
      if ((Object.keys(changes) as (keyof Concept)[]).every((key) => current[key] === changes[key])) return w
      return {
        ...w,
        global_concepts: w.global_concepts.map((c) => (c === current ? { ...c, ...changes } : c)),
      }
    })
  }
  function updateMastery(c: Concept, value: Mastery) {
    updateConcept(c.id, { mastery: value })
    setHint(value === 'mastered' ? c.id : '')
  }
  function move(changes: Record<string, XYPosition>) {
    commit((w) =>
      brain
        ? { ...w, brain_positions: { ...w.brain_positions, ...positions, ...changes } }
        : {
            ...w,
            canvases: w.canvases.map((c) =>
              c.canvas_id !== canvas?.canvas_id
                ? c
                : { ...c, node_refs: c.node_refs.map((n) => ({ ...n, ...changes[n.concept_id] })) },
            ),
          },
    )
  }
  function arrange() {
    move(layout(ids, edges, domains))
    fit()
  }
  function center(id: string, zoom = 1.05) {
    const p = flow.getNode(id)?.position
    if (p)
      window.setTimeout(
        () =>
          void flow.setCenter(p.x + cardSize.width / 2, p.y + cardSize.height / 2, { zoom, duration: 320 }),
        70,
      )
  }
  function action(id: string, op: Operation) {
    const c = all.get(id)
    if (!c || busy) return
    setTool('pointer')
    setHint('')
    if (op === 'focus') {
      if (focus === id) {
        setFocus('')
        fit()
        return
      }
      setFocus(id)
      select(id, 'summary', open)
      center(id, 1.26)
      return
    }
    if (!reviewMode) select(id, op)
    if (op === 'analogy') {
      void run(
        '生成类比',
        c.title,
        id,
        (signal, write) => api.analogy(c, write, signal),
        ({ analogy, counterexample }) => {
          updateConcept(id, (latest) => ({
            analogies: [...latest.analogies, { id: uid(), analogy, counterexample }],
          }))
          if (!reviewMode) show('analogy')
        },
      )
    } else {
      void run(
        '生成追问',
        c.title,
        id,
        (signal) => api.ask(c, signal),
        ({ question }) => {
          updateConcept(id, (latest) => ({
            socratic_logs: [...latest.socratic_logs, { id: uid(), question }],
          }))
          if (!reviewMode) show('ask')
        },
      )
    }
  }
  function evaluate(c: Concept, log: SocraticLog, answer: string) {
    void run(
      '分析回答',
      c.title,
      c.id,
      (signal) => api.evaluate(c, log.question, answer, signal),
      ({ feedback, suggested_mastery }) => {
        updateConcept(c.id, (latest) => ({
          socratic_logs: latest.socratic_logs.map((l) =>
            l.id === log.id ? { ...l, answer, feedback, suggested_mastery } : l,
          ),
        }))
        if (!reviewMode) select(c.id, 'ask')
      },
    )
  }
  function compare(source: string, target: string, intent: 'compare' | 'cause') {
    const a = all.get(source),
      b = all.get(target)
    if (!a || !b || source === target) return
    setPending(undefined)
    select(source, 'relation')
    const targetCanvasId = brain ? undefined : canvas?.canvas_id
    void run(
      intent === 'compare' ? '对比异同' : '推导因果',
      a.title + ' → ' + b.title,
      source,
      (signal, write) => api.compare(a, b, intent, write, signal),
      ({ label, comparison_note }) => {
        let committed: Edge | undefined
        commit((w) => {
          if (
            !w.global_concepts.some((c) => c.id === source) ||
            !w.global_concepts.some((c) => c.id === target)
          )
            return w
          const existing = w.global_edges.find(
            (e) => e.source === source && e.target === target && e.relation_type === intent,
          )
          const edge: Edge = {
            id: existing?.id ?? uid(),
            source,
            target,
            label,
            relation_type: intent,
            comparison_note,
          }
          committed = edge
          return {
            ...w,
            global_edges: [...w.global_edges.filter((e) => e.id !== edge.id), edge],
            canvases: w.canvases.map((c) => {
              if (!targetCanvasId || c.canvas_id !== targetCanvasId || c.edge_ids.includes(edge.id)) return c
              const present = new Set(c.node_refs.map((r) => r.concept_id))
              if (!present.has(source) || !present.has(target)) return c
              return { ...c, edge_ids: [...c.edge_ids, edge.id] }
            }),
          }
        })
        if (committed) inspect(committed)
      },
    )
  }
  function connectDirect(source: string, target: string) {
    const a = all.get(source),
      b = all.get(target)
    if (!a || !b || source === target || busy) return
    setPending(undefined)
    const defaultLabel = brain ? '跨画布关联' : '支撑'
    const kind = brain ? 'cross' : 'prerequisite'
    const targetCanvasId = brain ? undefined : canvas?.canvas_id
    edit(
      '建立概念连线',
      [{ label: `${a.title} → ${b.title} 的关系标签`, value: defaultLabel }],
      ([label]) => {
        let created: Edge | undefined
        commit((w) => {
          if (
            !w.global_concepts.some((c) => c.id === source) ||
            !w.global_concepts.some((c) => c.id === target)
          )
            return w
          const existing = w.global_edges.find(
            (e) => e.source === source && e.target === target && e.relation_type === kind,
          )
          const edge: Edge = {
            id: existing?.id ?? uid(),
            source,
            target,
            label,
            relation_type: kind,
            comparison_note: existing?.comparison_note,
          }
          created = edge
          return {
            ...w,
            global_edges: [...w.global_edges.filter((e) => e.id !== edge.id), edge],
            canvases: w.canvases.map((c) => {
              if (!targetCanvasId || c.canvas_id !== targetCanvasId || c.edge_ids.includes(edge.id)) return c
              const present = new Set(c.node_refs.map((r) => r.concept_id))
              if (!present.has(source) || !present.has(target)) return c
              return { ...c, edge_ids: [...c.edge_ids, edge.id] }
            }),
          }
        })
        if (created) inspect(created)
      },
    )
  }
  function inspect(e: Edge) {
    setRelation(e.id)
    select(e.source, 'relation')
  }
  function edit(title: string, fields: Field[], save: (values: string[]) => void, hint?: string) {
    setModal({ type: 'edit', title, fields, save, hint })
  }
  function editConcept(c: Concept) {
    edit(
      '编辑概念',
      [
        { label: '概念名称', value: c.title },
        { label: '核心定义', value: c.summary, lines: 4 },
        { label: '领域标签', value: c.domain_tag, suggestions: knownDomains },
      ],
      ([title, summary, domain_tag]) => updateConcept(c.id, { title, summary, domain_tag }),
      pool.has(c.id) ? '保存后将同步更新至知识大脑及所有关联画布。' : undefined,
    )
  }
  function reclassify(targetIds: string[], initial = '') {
    if (!targetIds.length || busy) return
    const set = new Set(targetIds)
    const first = all.get(targetIds[0])
    edit(
      '批量修改领域分类',
      [
        {
          label: `将所选 ${targetIds.length} 个概念归入领域`,
          value: initial || first?.domain_tag || '',
          suggestions: knownDomains,
        },
      ],
      ([domain_tag]) => {
        commit((w) => ({
          ...w,
          global_concepts: w.global_concepts.map((c) => (set.has(c.id) ? { ...c, domain_tag } : c)),
        }))
        notify(`已将 ${targetIds.length} 个概念归入「${domain_tag}」`)
      },
      '归入已有领域名称可自动合并泳道，支持 Ctrl+Z 撤销。',
    )
  }
  function renameDomain(oldName: string) {
    if (!brain || busy) return
    const affected = concepts.filter((c) => c.domain_tag === oldName).map((c) => c.id)
    if (!affected.length) return
    const set = new Set(affected)
    edit(
      '重命名领域分类',
      [{ label: '领域名称', value: oldName, suggestions: knownDomains.filter((d) => d !== oldName) }],
      ([domain_tag]) => {
        if (domain_tag === oldName) return
        commit((w) => ({
          ...w,
          global_concepts: w.global_concepts.map((c) => (set.has(c.id) ? { ...c, domain_tag } : c)),
        }))
        notify(`已将「${oldName}」中的 ${affected.length} 个概念归入「${domain_tag}」`)
      },
      '输入已有领域名称可将两个领域泳道合并，支持 Ctrl+Z 撤销。',
    )
  }
  function confirm(
    title: string,
    body: string,
    action: string,
    onOk: () => void,
    tone: 'primary' | 'destructive' = 'destructive',
  ) {
    setModal({ type: 'confirm', title, body, action, onOk, tone })
  }
  function remove(ids: string[]) {
    if (!ids.length || busy) return
    if (brain) {
      const targetSet = new Set(ids)
      const affectedCanvases = ws.canvases.filter((c) =>
        c.node_refs.some((r) => targetSet.has(r.concept_id)),
      ).length
      const firstTitle = ids.length === 1 ? all.get(ids[0])?.title : undefined
      const body = firstTitle
        ? `将从知识大脑${affectedCanvases ? `及 ${affectedCanvases} 张关联画布` : ''}彻底删除「${firstTitle}」及其笔记、类比、自测和连线。删除后可用 Ctrl+Z 撤销。`
        : `将从知识大脑${affectedCanvases ? `及 ${affectedCanvases} 张关联画布` : ''}彻底删除这 ${ids.length} 个概念及其全部学习记录和连线。删除后可用 Ctrl+Z 撤销。`
      confirm('从知识大脑彻底删除？', body, '彻底删除', () => {
        commit((w) => deleteFromBrain(w, ids))
        clear()
        setPlan([])
        if (window.innerWidth < 1000) setOpen(false)
        notify(`已从知识大脑删除 ${ids.length} 个概念（可按 Ctrl+Z 撤销）`)
      })
      return
    }
    const draftCount = ids.filter((id) => !pool.has(id)).length
    function apply() {
      commit((previous) => {
        const after = unlink(previous, canvas.canvas_id, ids)
        if (draftCount) setRemoved({ previous, after, ids, canvasId: canvas.canvas_id, draftCount })
        return after
      })
      clear()
      setPlan([])
      if (window.innerWidth < 1000) setOpen(false)
      if (!draftCount) notify('已移出画布，知识大脑中的记录已保留')
    }
    if (draftCount === ids.length) apply()
    else if (draftCount)
      confirm(
        '移出概念并删除草稿？',
        `将移出 ${ids.length - draftCount} 个已入脑概念，并删除 ${draftCount} 个草稿及其学习记录。`,
        '移出并删除草稿',
        apply,
      )
    else
      confirm(
        '移出当前画布？',
        `将移出 ${ids.length} 个概念及相关连线。知识大脑中的记录会保留。`,
        '移出',
        apply,
      )
  }
  function undoRemoval() {
    if (!removed || busy) return
    const { after, previous, canvasId, ids } = removed
    if (ws === after) history.undo()
    else commit((w) => restoreRemoved(w, previous, canvasId, ids))
    setRemoved(undefined)
    switchTo(canvasId)
    notify('已恢复概念和学习记录')
  }
  function deleteCanvas() {
    if (!canvas) return
    confirm(
      '删除画布？',
      '将删除「' +
        canvas.title +
        '」及其中的草稿、对话和复习进度。已入脑的概念和笔记会保留，指向这张画布的原话链接将移除。',
      '删除画布',
      () => {
        commit((w) => removeCanvas(w, canvas.canvas_id))
        reset()
      },
    )
  }
  function activate(change: Workspace | ((w: Workspace) => Workspace)) {
    let created: string | undefined
    commit((w) => {
      const next = typeof change === 'function' ? change(w) : change
      created = next.canvases.at(-1)?.canvas_id
      return next
    })
    reset()
    if (created) setCanvasId(created)
    setBrain(false)
    setTab('details')
    if (window.innerWidth < 1000) setOpen(false)
  }
  function createBlank() {
    edit('新建画布', [{ label: '画布名称', value: '' }], ([title]) => createBlankFromImport(title))
  }
  function createBlankFromImport(title: string) {
    if (busy) return
    activate((w) => addGraph(w, { title, nodes: [], edges: [] }))
    setModal(undefined)
    setOpen(true)
    setTab('chat')
  }
  function addNode() {
    edit(
      '添加概念',
      [
        { label: '概念名称', value: '' },
        { label: '核心定义', value: '', lines: 3 },
        {
          label: '领域标签',
          value: concepts[0]?.domain_tag ?? '未分类',
          suggestions: knownDomains,
        },
      ],
      ([title, summary, domain_tag]) => {
        const id = uid()
        const p = { x: Math.max(-342, ...ids.map((k) => positions[k].x)) + 342, y: 0 }
        const c: Concept = {
          id,
          title,
          summary,
          domain_tag,
          mastery: 'unlearned',
          analogies: [],
          socratic_logs: [],
          notes: '',
          source_canvas_ids: [canvas.canvas_id],
        }
        commit((w) => ({
          ...w,
          global_concepts: [...w.global_concepts, c],
          canvases: w.canvases.map((a) =>
            a.canvas_id !== canvas.canvas_id
              ? a
              : { ...a, node_refs: [...a.node_refs, { concept_id: id, ...p, status: 'draft' }] },
          ),
        }))
        select(id)
        fit()
      },
    )
  }
  // Documents and chat excerpts share the same undo boundary and view feedback.
  // Use the latest positions if a card moved while a reply was being extracted.
  function applyBatch(change: (w: Workspace) => ReturnType<typeof appendGraph>) {
    commit((current) => {
      const batch = change(current)
      imports.record(batch, current)
      return batch.workspace
    })
    clear()
    setToast('')
    setRemoved(undefined)
    setPlan([])
    setDone([])
    setSection({ name: 'summary', at: Date.now() })
    if (window.innerWidth < 1000) setOpen(false)
  }
  function openChat(source?: SourceChatRef) {
    if (source) {
      const origin = ws.canvases.find((c) => c.canvas_id === source.canvas_id)
      if (!origin?.chat_messages?.some((m) => m.id === source.message_id)) {
        notify('原对话已不在工作区中')
        return false
      }
      if (brain || canvas !== origin) {
        if (busy) {
          notify('请等待当前任务完成，或先取消任务')
          return false
        }
        switchTo(origin.canvas_id)
      }
    } else if (brain || !canvas) return false
    setTab('chat')
    setOpen(true)
    return true
  }
  const chat = useChat({
    canvas: brain ? undefined : canvas,
    active: open && tab === 'chat' && !brain,
    concepts,
    edges,
    busy: !!busy,
    run,
    commit,
    applyBatch,
    openChat,
    notify,
    locateNode(id) {
      setFocus('')
      select(id, 'summary', false)
      center(id)
      if (window.innerWidth < 1000) setOpen(false)
    },
  })
  function decompose(text: string, title: string, mode: 'create' | 'append' = 'create') {
    setToast('')
    if (mode === 'append') {
      if (brain || !canvas) return notify('请先打开要追加资料的学习画布')
      const targetCanvasId = canvas.canvas_id
      void run(
        '增量建图',
        canvas.title,
        undefined,
        (signal) => api.append(text, concepts, edges, signal),
        (graph) => {
          applyBatch((current) => appendGraph(current, targetCanvasId, graph))
          setModal(undefined)
        },
      )
      return
    }
    void run(
      '拆解资料',
      title || text.slice(0, 24),
      undefined,
      (signal) => api.decompose(text, title, signal),
      (graph) => {
        activate((w) => addGraph(w, { ...graph, title: title || graph.title }))
        setModal(undefined)
        notify('已生成 ' + graph.nodes.length + ' 个草稿概念')
      },
    )
  }
  function weave(target = canvas) {
    const incoming =
      target?.node_refs.filter((n) => n.status === 'draft').map((n) => all.get(n.concept_id)!) ?? []
    if (!incoming.length) {
      notify('当前画布的概念都已入脑')
      return
    }
    if (brain || target !== canvas) switchTo(target.canvas_id)
    void run(
      '比对知识大脑',
      target.title,
      undefined,
      (signal) =>
        api.consolidate(
          incoming,
          [...pool].map((id) => all.get(id)!),
          signal,
        ),
      (proposals) => setModal({ type: 'merge', proposals }),
    )
  }
  function merge(approved: Proposals) {
    commit((w) => consolidate(w, canvas.canvas_id, approved))
    reset()
    notify('已沉淀入大脑，所有引用将同步更新')
  }
  function derive() {
    const chosen = selection.length ? selection : ids
    edit(
      '创建专题冲刺画布',
      [{ label: '画布名称', value: '专题冲刺 · ' + chosen.length + ' 个概念' }],
      ([title]) => activate((w) => deriveCanvas(w, chosen, title)),
    )
  }
  function deriveFiltered() {
    if (!ids.length || busy) return
    const name = filter === 'weak' ? '薄弱概念' : '跨画布关联'
    activate((w) => deriveCanvas(w, ids, name + '冲刺 · ' + ids.length + ' 个概念'))
    notify('已用全部 ' + ids.length + ' 个筛选结果创建冲刺画布')
  }
  function saveReviewSession(next: ReviewSession | null) {
    const clean = next ? normalizeReviewSession(next) : null
    if (brain) {
      commit((w) => ({ ...w, brain_review_session: clean }))
      return
    }
    const id = canvas?.canvas_id
    if (!id) return
    commit((w) => ({
      ...w,
      canvases: w.canvases.map((c) => (c.canvas_id === id ? { ...c, review_session: clean } : c)),
    }))
  }
  function applyReviewPlan(next: ReviewSession, openReview: boolean) {
    function apply() {
      if (next !== reviewSession || sanitizedReview.removedCount > 0) saveReviewSession(next)
      setPlan(next.steps)
      setDone(next.completed_node_ids)
      if (openReview) {
        setReviewRevealed(false)
        setReviewChatOpen(false)
        setReviewMode(true)
      }
    }
    if (resumableReview && resumableReview.session.plan_id !== next.plan_id) {
      confirm(
        '切换复习路径？',
        '此操作会替换当前未完成的复习进度。掌握度和笔记会保留。',
        '使用新路径',
        apply,
        'primary',
      )
    } else apply()
  }
  function togglePlanStep(id: string) {
    if (busy) return
    const existing =
      reviewSession &&
      samePlanOrder(reviewSession, plan) &&
      (reviewSession.status === 'active' || done.length > 0)
        ? reviewSession
        : createReviewSession(plan, all)
    if (!existing) return
    const completed = new Set(existing.completed_node_ids)
    if (!completed.delete(id)) completed.add(id)
    const next = existing.node_ids.findIndex((key) => !completed.has(key))
    applyReviewPlan(
      {
        ...existing,
        completed_node_ids: [...completed],
        current_index: next < 0 ? existing.current_index : next,
        status: next < 0 ? 'completed' : 'active',
      },
      false,
    )
  }
  function startReview(startIndex?: number) {
    if (busy) return
    if (reviewSession?.status === 'active' && (samePlanOrder(reviewSession, plan) || !plan.length)) {
      applyReviewPlan(
        startIndex === undefined ? reviewSession : jumpToReviewStep(reviewSession, startIndex),
        true,
      )
      return
    }
    const sourceSteps = plan.length ? plan : (reviewSession?.steps ?? [])
    const created = createReviewSession(
      sourceSteps,
      all,
      startIndex ?? 0,
      done.length === sourceSteps.length ? [] : done,
    )
    if (!created) {
      notify('复习路径中没有可用概念，已停留在编辑模式')
      return
    }
    applyReviewPlan(created, true)
  }
  function resumeReview() {
    if (busy || !reviewSession) return
    applyReviewPlan(reviewSession, true)
    if (sanitizedReview.removedCount) notify(`已自动跳过 ${sanitizedReview.removedCount} 个已删除概念`)
  }
  function leaveReviewStep(next: () => void) {
    function proceed() {
      setReviewNote(undefined)
      setReviewChatOpen(false)
      setReviewRevealed(false)
      next()
    }
    if (reviewNote && reviewNote.text.trim() !== all.get(reviewNote.nodeId)?.notes.trim()) {
      confirm(
        '笔记尚未保存',
        '保存本步笔记后继续。若要放弃修改，请先取消编辑。',
        '保存并继续',
        () => {
          updateConcept(reviewNote.nodeId, { notes: reviewNote.text.trim() })
          proceed()
        },
        'primary',
      )
    } else proceed()
  }
  function exitReview() {
    leaveReviewStep(() => {
      if (busy) agents.cancel()
      const showPlan = !(brain && filter !== 'all') ? reviewSession : null
      setPlan(showPlan?.steps ?? [])
      setDone(showPlan?.completed_node_ids ?? [])
      setReviewTopoOpen(false)
      setReviewMode(false)
      fit()
    })
  }
  function reviewJump(index: number) {
    if (
      !reviewSession ||
      busy ||
      (reviewSession.status === 'active' && index === reviewSession.current_index)
    )
      return
    leaveReviewStep(() => saveReviewSession(jumpToReviewStep(reviewSession, index)))
  }
  function reviewPrev() {
    if (!reviewSession || reviewSession.status === 'completed' || reviewSession.current_index <= 0) return
    reviewJump(reviewSession.current_index - 1)
  }
  function reviewNext() {
    if (
      !reviewSession ||
      reviewSession.status === 'completed' ||
      reviewSession.current_index >= reviewSession.node_ids.length - 1
    )
      return
    reviewJump(reviewSession.current_index + 1)
  }
  function reviewCompleteStep() {
    if (!reviewSession || busy || reviewSession.status === 'completed') return
    leaveReviewStep(() => {
      const next = advanceReviewStep(reviewSession, validReviewIds)
      saveReviewSession(next)
      if (!next) {
        setReviewMode(false)
        notify('当前复习路径已无有效概念，已退回编辑模式')
      }
    })
  }
  function replanWeakFromReview(weakConcepts: Concept[]) {
    if (!weakConcepts.length || busy) return
    const weakIds = new Set(weakConcepts.map((c) => c.id))
    const relevantEdges = edges.filter((e) => weakIds.has(e.source) && weakIds.has(e.target))
    void run(
      '规划复习路径',
      `薄弱项巩固 · ${weakConcepts.length} 个概念`,
      undefined,
      (signal) => api.plan(weakConcepts, relevantEdges, signal),
      ({ steps }) => {
        setPlan(steps)
        setDone([])
        const created = createReviewSession(steps, all, 0, [])
        if (!created) {
          setReviewMode(false)
          notify('未能生成有效复习路径，已退回编辑模式')
          return
        }
        saveReviewSession(created)
        setReviewRevealed(false)
        setReviewChatOpen(false)
        setReviewMode(true)
      },
    )
  }
  function consolidateFromReview() {
    if (busy) return
    if (brain) {
      exitReview()
      return
    }
    if (!drafts.length) {
      notify('当前画布的概念均已实时同步至知识大脑')
      return
    }
    exitReview()
    weave()
  }
  function review() {
    show('plan')
    void run(
      '规划复习路径',
      brain ? '知识大脑' : canvas.title,
      undefined,
      (signal) => api.plan(concepts, edges, signal),
      ({ steps }) => {
        setPlan(steps)
        setDone(
          reviewSession?.status === 'active' && samePlanOrder(reviewSession, steps)
            ? reviewSession.completed_node_ids
            : [],
        )
        show('plan')
        setFocus('')
        fit()
      },
    )
  }
  function travel(redo = false) {
    if (busy) return
    setRemoved(undefined)
    if (redo) history.redo()
    else history.undo()
    reset()
  }
  return {
    ...history,
    ...agents,
    chat,
    imports,
    restoring,
    setRestoring,
    removed,
    setRemoved,
    undoRemoval,
    unsynced,
    deriveFiltered,
    notify,
    toast,
    theme,
    setTheme,
    canvas,
    brain,
    filter,
    setFilter,
    tool,
    setTool,
    selection,
    setSelected,
    focus,
    setFocus,
    testHint,
    current,
    drafts,
    relation,
    pending,
    setPending,
    open,
    setOpen,
    mapOpen,
    setMapOpen,
    spacePan,
    setSpacePan,
    tab,
    setTab,
    section,
    show,
    modal,
    setModal,
    plan,
    setPlan,
    done,
    setDone,
    reviewMode,
    reviewSession,
    resumableReview,
    reviewCurrentId,
    reviewAutoFocus,
    setReviewAutoFocus,
    reviewMaskMode,
    setReviewMaskMode,
    reviewRevealed,
    setReviewRevealed,
    reviewChatOpen,
    setReviewChatOpen,
    reviewTopoOpen,
    setReviewTopoOpen,
    reviewNote,
    setReviewNote,
    togglePlanStep,
    startReview,
    resumeReview,
    exitReview,
    reviewJump,
    reviewPrev,
    reviewNext,
    reviewCompleteStep,
    replanWeakFromReview,
    consolidateFromReview,
    fitKey,
    fit,
    zoomIn,
    zoomOut,
    zoomReset,
    all,
    ids,
    edges,
    positions,
    concepts,
    select,
    clear,
    reset,
    switchTo,
    updateConcept,
    updateMastery,
    move,
    arrange,
    center,
    action,
    evaluate,
    compare,
    connectDirect,
    inspect,
    edit,
    editConcept,
    reclassify,
    renameDomain,
    confirm,
    remove,
    deleteCanvas,
    createBlank,
    createBlankFromImport,
    addNode,
    decompose,
    weave,
    merge,
    derive,
    review,
    travel,
  }
}
export type Controller = ReturnType<typeof useController>
