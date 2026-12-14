import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BaseEdge,
  ConnectionLineType,
  ConnectionMode,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  SelectionMode,
  ViewportPortal,
  getViewportForBounds,
  useReactFlow,
  useViewport,
  type Edge as FlowEdge,
  type EdgeProps,
  type Node as FlowNode,
  type NodeProps,
  type XYPosition,
} from '@xyflow/react'
import {
  ArrowLeftRight,
  ArrowRight,
  CheckCheck,
  CircleCheck,
  ChevronsDown,
  Focus,
  GitFork,
  Hand,
  LayoutDashboard,
  Lightbulb,
  Link2,
  LoaderCircle,
  Map as MapIcon,
  Maximize,
  MessageCircleQuestion,
  MessagesSquare,
  Minus,
  MousePointer2,
  PanelRightOpen,
  PenLine,
  Play,
  Plus,
  Redo2,
  Route,
  ScanSearch,
  SquareDashedMousePointer,
  SquarePlus,
  Tag,
  Trash2,
  Undo2,
  WandSparkles,
  X,
} from 'lucide-react'
import type { Concept, Edge } from './model'
import { levels, type Controller, type Tool } from './controller'
import { IconButton, MasteryMenu } from './ui'
import { removalLabel } from './removal'
import { TechnicalText } from './TechnicalText'
import { cardSize } from './layout'
import { routeEdges, shortLabel, type EdgeRoute } from './routing'
import { ContextMenu, type CanvasMenu } from './ContextMenu'

export type ReviewBoardOptions = {
  highlightedEdgeId?: string
  highlightedNodeId?: string
  focusTick?: number
  fullPreview?: boolean
  onJumpStep?: (index: number) => void
}

type CardNode = FlowNode<
  { c: Concept; app: Controller; draft: boolean; active: boolean; step: number; linked?: boolean },
  'card'
>
type Link = FlowEdge<
  {
    edge: Edge
    app: Controller
    dim: boolean
    route: EdgeRoute
    compact: boolean
    showLabel: boolean
    paired: boolean
    toggle: () => void
  },
  'link'
>
// Cards are fixed-size. Replacing a controlled node without its handle bounds
// makes React Flow unmount every incident edge until the next DOM measurement.
const { width: cardWidth, height: cardHeight } = cardSize
const reviewCardSize = { width: 162, height: 54 } as const
const handleSize = 11
function buildHandles(width: number, height: number) {
  return [
    { position: Position.Left, x: 0, y: height / 2 },
    { position: Position.Right, x: width, y: height / 2 },
    { position: Position.Top, x: width / 2, y: 0 },
    { position: Position.Bottom, x: width / 2, y: height },
  ].map(({ position, x, y }) => ({
    id: position,
    position,
    type: 'source' as const,
    x: x - handleSize / 2,
    y: y - handleSize / 2,
    width: handleSize,
    height: handleSize,
  }))
}
const cardHandles = buildHandles(cardWidth, cardHeight)
const reviewCardHandles = buildHandles(reviewCardSize.width, reviewCardSize.height)
const agentMime = 'application/x-mindcanvas-agent'

function Card({ data, selected }: NodeProps<CardNode>) {
  const { app: a, c, draft, active, step, linked } = data
  const [drag, setDrag] = useState(false)
  const job = a.busy?.target === c.id ? a.busy : null
  const focused = a.focus === c.id
  const fresh = !a.reviewMode && a.imports.highlights.nodes.has(c.id)
  const reused = !a.reviewMode && (a.imports.highlights.reused.has(c.id) || a.chat.pulse?.id === c.id)
  const reviewCurrent = a.reviewMode && a.reviewCurrentId === c.id
  const stepDone = a.reviewMode ? !!a.reviewSession?.completed_node_ids.includes(c.id) : a.done.includes(c.id)

  if (a.reviewMode) {
    return (
      <article
        className={
          'concept review-compact' +
          (reviewCurrent ? ' selected review-current' : '') +
          (linked ? ' review-linked-target' : '')
        }
      >
        {reviewCardHandles.map(({ id, type, position }) => (
          <Handle key={id} type={type} id={id} position={position} />
        ))}
        {step > 0 && (
          <span className={'step-badge' + (stepDone ? ' completed' : '')}>
            {stepDone ? <CheckCheck size={14} /> : step}
          </span>
        )}
        <div className="review-compact-row">
          <i className={'dot ' + c.mastery} title={levels[c.mastery]} />
          <h3 className="review-compact-title" title={c.title}>
            <TechnicalText text={c.title} inline />
          </h3>
        </div>
      </article>
    )
  }
  return (
    <article
      className={
        'concept nokey' +
        (selected && !a.reviewMode ? ' selected' : '') +
        (reviewCurrent ? ' selected review-current' : '') +
        (draft ? ' draft' : '') +
        (fresh ? ' imported' : '') +
        (reused ? ' reused' : '') +
        (drag ? ' drop' : '') +
        (job ? ' working' : '')
      }
      onDragOver={(e) => {
        if (!a.reviewMode && e.dataTransfer.types.includes(agentMime)) {
          e.preventDefault()
          setDrag(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false)
      }}
      onDrop={(e) => {
        if (a.reviewMode) return
        e.preventDefault()
        setDrag(false)
        const op = e.dataTransfer.getData(agentMime)
        if (op === 'ask' || op === 'analogy') a.action(c.id, op)
      }}
    >
      {cardHandles.map(({ id, type, position }) => (
        <Handle key={id} type={type} id={id} position={position} />
      ))}
      {fresh && (
        <span className="new-badge" aria-label="新增概念">
          NEW
        </span>
      )}
      {step > 0 && (
        <span className={'step-badge' + (stepDone ? ' completed' : '')}>
          {stepDone ? <CheckCheck size={16} /> : step}
        </span>
      )}
      {!a.reviewMode && active && !a.pending && (
        <div
          className="quick surface nodrag nopan"
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <button disabled={!!a.busy} onClick={() => a.action(c.id, 'analogy')}>
            <WandSparkles className="blue" />
            类比
          </button>
          <button disabled={!!a.busy} onClick={() => a.action(c.id, 'ask')}>
            <ScanSearch className="violet" />
            追问
          </button>
          {!a.brain && (
            <button disabled={!!a.busy} onClick={() => a.chat.discuss(c.id)}>
              <MessagesSquare className="blue" />
              讨论
            </button>
          )}
          <span className="divider" />
          <button className={focused ? 'accent' : ''} onClick={() => a.action(c.id, 'focus')}>
            <Focus />
            {focused ? '退出' : '聚焦'}
          </button>
        </div>
      )}
      <div className="card-head">
        <h3 title={c.title}>
          <TechnicalText text={c.title} inline />
        </h3>
        <MasteryMenu app={a} c={c} compact />
      </div>
      <p className="card-copy" title={c.summary}>
        <TechnicalText text={c.summary} inline />
      </p>
      <div className="card-bottom">
        {job ? (
          <span className="flex items-center gap-2 accent">
            <LoaderCircle className="animate-spin" size={15} />
            {job.name}中…
          </span>
        ) : (
          <>
            {!!c.analogies.length && (
              <button
                className="chip analogy nodrag"
                aria-label={c.analogies.length + ' 条类比'}
                title="查看类比"
                onClick={(e) => {
                  e.stopPropagation()
                  a.select(c.id, 'analogy')
                }}
              >
                <Lightbulb />
                {c.analogies.length}
              </button>
            )}
            {!!c.socratic_logs.length && (
              <button
                className="chip quiz nodrag"
                aria-label={c.socratic_logs.length + ' 次自测'}
                title="查看自测"
                onClick={(e) => {
                  e.stopPropagation()
                  a.select(c.id, 'ask')
                }}
              >
                <MessageCircleQuestion />
                {c.socratic_logs.length}
              </button>
            )}
          </>
        )}
        {draft && <span className="draft-tag">草稿</span>}
      </div>
      {!a.reviewMode && a.testHint === c.id && (
        <button
          className="quiz-hint nodrag"
          onClick={(e) => {
            e.stopPropagation()
            a.action(c.id, 'ask')
          }}
        >
          检验一下？
        </button>
      )}
    </article>
  )
}
function Relation({ data, style, markerEnd }: EdgeProps<Link>) {
  const { app: a, edge: e, dim, route, compact, toggle, paired, showLabel } = data!
  const special = !['prerequisite', 'evolution'].includes(e.relation_type)
  const label = special ? e.label : shortLabel(e.label)
  return (
    <>
      <BaseEdge path={route.path} markerEnd={markerEnd} style={style} />
      {(special || showLabel) && (
        <EdgeLabelRenderer>
          <button
            className={'edge-label nodrag nopan ' + e.relation_type + (paired ? ' related' : '')}
            style={{
              transform: `translate(-50%, -50%) translate(${route.x}px,${route.y}px)`,
              opacity: dim ? 0.5 : 1,
            }}
            aria-label={e.label || label}
            disabled={a.reviewMode}
            aria-expanded={special ? !compact : undefined}
            title={e.label || label}
            onClick={(event) => {
              event.stopPropagation()
              a.inspect(e)
              if (special) toggle()
            }}
          >
            {special &&
              (['compare', 'contrast'].includes(e.relation_type) ? <ArrowLeftRight /> : <ArrowRight />)}
            {!compact && <span>{label}</span>}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
const nodeTypes = { card: Card }
const edgeTypes = { link: Relation }

function ImportToast({ app: a }: { app: Controller }) {
  const batch = a.imports.notice
  if (!batch || a.modal || a.brain || a.busy || a.toast || a.removed) return null
  return (
    <div className="import-toast" role="status" aria-live="polite">
      <span className="import-summary">
        <CircleCheck size={17} />
        已新增 {batch.addedIds.length} 个概念、复用 {batch.reusedIds.length} 个概念、建立{' '}
        {batch.edgeIds.length} 条关联
      </span>
      <div className="import-actions">
        <button onClick={a.arrange} title="重新排版整张画布">
          <LayoutDashboard size={15} />
          一键自动排版
        </button>
        <button
          disabled={!batch.canRevert || !a.canUndo}
          title={batch.canRevert ? '恢复导入前的画布和笔记' : '本次未产生新的修改'}
          onClick={() => a.travel()}
        >
          <Undo2 size={15} />
          撤销本次导入
        </button>
      </div>
      <IconButton label="关闭导入提示" onClick={a.imports.dismiss}>
        <X size={15} />
      </IconButton>
    </div>
  )
}

function Zoom({ fit }: { fit: () => void }) {
  const flow = useReactFlow()
  const { zoom } = useViewport()
  return (
    <div className="zoom surface">
      <IconButton label="缩小" title="缩小 (-)" onClick={() => void flow.zoomOut({ duration: 160 })}>
        <Minus />
      </IconButton>
      <button
        className="zoom-number"
        title="恢复 100% (Ctrl+0)"
        onClick={() => void flow.zoomTo(1, { duration: 160 })}
      >
        {Math.round(zoom * 100)}%
      </button>
      <IconButton label="放大" title="放大 (+)" onClick={() => void flow.zoomIn({ duration: 160 })}>
        <Plus />
      </IconButton>
      <span className="divider" />
      <IconButton label="适应画布" title="适应画布 (0)" onClick={fit}>
        <Maximize />
      </IconButton>
    </div>
  )
}
function Toolbar({ app: a }: { app: Controller }) {
  const modes = [
    ['pointer', '选择 (V)', '选择 (V) · 左键单击选卡、拖动空白平移', MousePointer2],
    ['hand', '平移 (H)', '平移 (H) · 任意模式可按住空格或中键拖动平移', Hand],
    ['select', '框选 (S)', '框选 (S) · 左键拖框多选，中键或空格可平移', SquareDashedMousePointer],
  ] as const
  const tools = [
    ['analogy', '类比魔法棒', WandSparkles],
    ['ask', '苏格拉底追问', ScanSearch],
  ] as const
  const draftCount = a.drafts.filter((c) => a.selection.includes(c.id)).length
  return (
    <>
      <div className="board-actions">
        <div className="surface action-strip">
          <button title="自动排版" aria-label="自动排版" disabled={!a.ids.length} onClick={a.arrange}>
            <LayoutDashboard />
            <span>自动排版</span>
          </button>
          <span className="divider" />
          <button
            title="规划复习路径"
            aria-label="规划复习路径"
            disabled={!!a.busy || !a.ids.length}
            onClick={a.review}
          >
            <Route />
            <span>规划复习路径</span>
          </button>
        </div>
        {a.resumableReview && (
          <button
            className="surface resume-review-pill"
            disabled={!!a.busy}
            onClick={a.resumeReview}
            title="从上次离开的复习步骤继续"
          >
            <Play size={14} fill="currentColor" />
            <span>
              继续复习 ({a.resumableReview.completed} / {a.resumableReview.total})
            </span>
          </button>
        )}
        {!a.brain && a.canvas && (
          <button
            className="surface add-concept"
            aria-label="手动新建概念"
            title="手动新建概念"
            disabled={!!a.busy}
            onClick={a.addNode}
          >
            <SquarePlus size={17} />
            <span>手动新建概念</span>
          </button>
        )}
        <div className="surface action-strip">
          <IconButton disabled={!a.canUndo || !!a.busy} label="撤销 (Ctrl+Z)" onClick={() => a.travel()}>
            <Undo2 />
          </IconButton>
          <IconButton
            disabled={!a.canRedo || !!a.busy}
            label="重做 (Ctrl+Shift+Z)"
            onClick={() => a.travel(true)}
          >
            <Redo2 />
          </IconButton>
        </div>
      </div>
      {a.brain && (
        <div className="filters surface">
          {(
            [
              ['all', '全部'],
              ['weak', '仅看薄弱'],
              ['cross', '跨画布关联'],
            ] as const
          ).map(([k, text]) => (
            <button
              aria-pressed={a.filter === k}
              key={k}
              onClick={() => {
                a.reset()
                a.setFilter(k)
              }}
            >
              {text}
            </button>
          ))}
          {a.filter !== 'all' && a.ids.length > 0 && (
            <button className="derive-filtered" disabled={!!a.busy} onClick={a.deriveFiltered}>
              将当前 {a.ids.length} 个筛选结果生成冲刺画布
            </button>
          )}
        </div>
      )}
      {!a.open && (
        <IconButton label="打开详情" className="surface open-panel" onClick={() => a.setOpen(true)}>
          <PanelRightOpen />
        </IconButton>
      )}
      <div className="dock surface">
        {tools.map(([k, label, Icon]) => {
          const agent = k === 'analogy' || k === 'ask'
          function choose(t: Tool) {
            if (agent && a.current) a.action(a.current.id, k)
            else a.setTool(a.tool === t ? 'pointer' : t)
          }
          return (
            <div key={k}>
              <button
                className={'icon tool ' + k}
                aria-label={label}
                data-tip={label + (agent ? ' · 可拖到概念上' : '')}
                aria-pressed={a.tool === k}
                disabled={!!a.busy && agent}
                draggable={agent}
                onDragStart={(e) => {
                  e.dataTransfer.setData(agentMime, k)
                  e.dataTransfer.effectAllowed = 'copy'
                }}
                onClick={() => choose(k)}
              >
                <Icon />
                <span>{k === 'analogy' ? '拖入类比' : '拖入自测'}</span>
              </button>
            </div>
          )
        })}
      </div>
      <div className="modes surface" aria-label="画布操作">
        {modes.map(([key, label, tip, Icon]) => {
          const active = a.spacePan ? key === 'hand' : a.tool === key
          return (
            <button
              key={key}
              title={tip}
              aria-label={label}
              aria-pressed={active}
              onClick={() => a.setTool(key)}
            >
              <Icon size={16} fill={key === 'pointer' ? 'currentColor' : 'none'} />
              {label.split(' ')[0]}
            </button>
          )
        })}
      </div>
      <Zoom
        fit={() => {
          a.setFocus('')
          a.fit()
        }}
      />
      <div className="legend">
        {Object.entries(levels).map(([key, label]) => (
          <span key={key}>
            <i className={'dot ' + key} />
            {label}
          </span>
        ))}
      </div>
      {a.selection.length > 1 && (
        <div className="multi surface">
          已选 {a.selection.length} 个概念
          {a.brain ? (
            <>
              <button className="btn primary" onClick={a.derive} disabled={!!a.busy}>
                创建冲刺画布
              </button>
              <button className="btn" onClick={() => a.reclassify(a.selection)} disabled={!!a.busy}>
                <Tag size={15} />
                修改领域
              </button>
              <button className="btn destructive" onClick={() => a.remove(a.selection)} disabled={!!a.busy}>
                <Trash2 size={15} />
                彻底删除
              </button>
            </>
          ) : (
            <>
              <button className="btn" onClick={() => a.reclassify(a.selection)} disabled={!!a.busy}>
                <Tag size={15} />
                修改领域
              </button>
              <button
                className={'btn ' + (draftCount ? 'destructive' : 'primary')}
                onClick={() => a.remove(a.selection)}
                disabled={!!a.busy}
              >
                {removalLabel(draftCount, a.selection.length)}
              </button>
            </>
          )}
          <IconButton label="取消选择" onClick={a.clear}>
            <X />
          </IconButton>
        </div>
      )}
    </>
  )
}
// Turn the horizontal graph down the page on phones. Save drag movements
// in the same coordinate system as desktop, so resizing never rewrites data.
function project(points: Record<string, XYPosition>, mobile: boolean, inverse = false) {
  if (!mobile) return points
  return Object.fromEntries(
    Object.entries(points).map(([id, { x, y }]) => [
      id,
      inverse ? { x: y, y: x / 1.12 } : { x: y * 1.12, y: x },
    ]),
  )
}

// Gently tighten excess Dagre spacing for compact cards in Review Mode without
// overlapping user-placed cards or modifying persisted coordinates.
function compactReviewPositions(points: Record<string, XYPosition>) {
  const entries = Object.entries(points)
  if (entries.length <= 1) return points
  const minX = Math.min(...entries.map(([, p]) => p.x))
  const minY = Math.min(...entries.map(([, p]) => p.y))
  const scale = (sx: number, sy: number) =>
    Object.fromEntries(
      entries.map(([id, p]) => [id, { x: minX + (p.x - minX) * sx, y: minY + (p.y - minY) * sy }]),
    )
  const safe = (candidate: Record<string, XYPosition>) => {
    const vals = Object.values(candidate)
    const padX = reviewCardSize.width + 24
    const padY = reviewCardSize.height + 16
    for (let i = 0; i < vals.length; i++) {
      for (let j = i + 1; j < vals.length; j++) {
        if (Math.abs(vals[i].x - vals[j].x) < padX && Math.abs(vals[i].y - vals[j].y) < padY) return false
      }
    }
    return true
  }
  const compact = scale(0.54, 0.4)
  if (safe(compact)) return compact
  const tight = scale(0.68, 0.52)
  if (safe(tight)) return tight
  const mild = scale(0.84, 0.7)
  if (safe(mild)) return mild
  return points
}

function collectOneHopIds(currentId: string | undefined, edges: Edge[], visible: Set<string>) {
  const result = new Set<string>()
  if (!currentId || !visible.has(currentId)) return result
  result.add(currentId)
  for (const e of edges) {
    if (e.source === currentId && visible.has(e.target)) result.add(e.target)
    else if (e.target === currentId && visible.has(e.source)) result.add(e.source)
  }
  return result
}

export function Board({ app: a, review }: { app: Controller; review?: ReviewBoardOptions }) {
  const ref = useRef<HTMLElement>(null)
  const flow = useReactFlow()
  const [hover, setHover] = useState('')
  const [contextMenu, setContextMenu] = useState<CanvasMenu>()
  const closeContextMenu = useCallback(() => setContextMenu(undefined), [])
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [moving, setMoving] = useState<Record<string, XYPosition>>({})
  const effectiveTool: Tool = a.reviewMode ? 'hand' : a.spacePan ? 'hand' : a.tool
  const [width, setWidth] = useState(0)
  // Narrowing the board by dragging the desktop drawer must never rotate the graph.
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const portrait = !a.reviewMode && viewportWidth < 640
  const nodeSize = a.reviewMode ? reviewCardSize : cardSize
  const nodeHandles = a.reviewMode ? reviewCardHandles : cardHandles
  const pos = useMemo(() => {
    if (a.reviewMode) return compactReviewPositions(a.positions)
    return { ...project(a.positions, portrait), ...moving }
  }, [a.positions, a.reviewMode, portrait, moving])
  const routes = useMemo(() => routeEdges(a.edges, pos, nodeSize), [a.edges, pos, nodeSize])
  const oneHopIds = useMemo(
    () => (a.reviewMode ? collectOneHopIds(a.reviewCurrentId, a.edges, new Set(a.ids)) : new Set<string>()),
    [a.reviewMode, a.reviewCurrentId, a.edges, a.ids],
  )
  const graph = useRef(a)
  graph.current = a
  const latestPos = useRef(pos)
  latestPos.current = pos
  const latestOneHop = useRef(oneHopIds)
  latestOneHop.current = oneHopIds
  const fullPreview = !!review?.fullPreview
  useLayoutEffect(() => {
    const el = ref.current!
    function fit() {
      const { ids, brain, reviewMode, reviewAutoFocus, reviewCurrentId, reviewSession } = graph.current
      const w = el.clientWidth,
        h = el.clientHeight
      const mobile = w < 640
      const positions = reviewMode
        ? latestPos.current
        : project(graph.current.positions, window.innerWidth < 640)
      setWidth(w)
      if (!ids.length || !w || !h) return
      if (reviewMode) {
        if (fullPreview || reviewSession?.status === 'completed') {
          const targetIds = !fullPreview && reviewSession?.node_ids.length ? reviewSession.node_ids : ids
          void flow.fitView({
            nodes: targetIds.map((id) => ({ id })),
            padding: fullPreview ? 0.14 : 0.18,
            minZoom: fullPreview ? 0.2 : 0.35,
            maxZoom: fullPreview ? 1 : 0.95,
            duration: 0,
          })
          return
        }
        if (reviewAutoFocus && reviewCurrentId && latestOneHop.current.size) {
          void flow.fitView({
            nodes: [...latestOneHop.current].map((id) => ({ id })),
            padding: 0.18,
            minZoom: 0.7,
            maxZoom: 0.95,
            duration: 0,
          })
          return
        }
      }
      const { width: nw, height: nh } = reviewMode ? reviewCardSize : cardSize
      const xs = ids.map((id) => positions[id].x),
        ys = ids.map((id) => positions[id].y)
      const left = Math.min(...xs),
        top = Math.min(...ys)
      const gw = Math.max(...xs) - left + nw,
        gh = Math.max(...ys) - top + nh
      // Use the new coordinates directly, even if React Flow is still measuring
      // the previous frame. Reserve room for fixed controls and the card toolbar.
      const start = reviewMode ? 18 : mobile ? 16 : window.innerWidth < 1000 ? 32 : 110
      const end = reviewMode ? 18 : mobile ? 16 : 34
      const head = reviewMode
        ? 18
        : (mobile ? 82 : 120) + (brain ? (mobile && graph.current.filter !== 'all' ? 94 : 52) : 0)
      const foot = reviewMode ? 18 : mobile ? 130 : h < 720 ? 110 : 145
      const maxZoom = reviewMode ? 0.95 : 1
      const { zoom: fitted } = getViewportForBounds(
        { x: left, y: top, width: gw, height: gh },
        w,
        h,
        0.04,
        maxZoom,
        0.15,
      )
      const zoom = Math.max(
        0.04,
        Math.min(
          !reviewMode && mobile && ids.length <= 5 ? 1 : fitted,
          (w - start - end) / gw,
          (h - head - foot) / gh,
        ),
      )
      void flow.setViewport({
        x: (w - gw * zoom + start - end) / 2 - left * zoom,
        y: (h - gh * zoom + head - foot) / 2 - top * zoom,
        zoom,
      })
    }
    const obs = new ResizeObserver(fit)
    obs.observe(el)
    const f = requestAnimationFrame(fit)
    return () => {
      obs.disconnect()
      cancelAnimationFrame(f)
    }
  }, [a.fitKey, a.brain, a.canvas?.canvas_id, a.reviewMode, fullPreview, flow])
  const importFocus = a.imports.notice?.focusIds
  useLayoutEffect(() => {
    if (!importFocus?.length) return
    // Fit once, after the controlled nodes and their measured bounds are in
    // React Flow. Dismissing the toast or a highlight must not reset the view.
    const frame = requestAnimationFrame(() => {
      const board = ref.current!
      const narrow = board.clientWidth < 640
      const compact = board.clientHeight < 530
      void flow.fitView({
        nodes: importFocus.map((id) => ({ id })),
        padding: {
          top: compact ? '62px' : '98px',
          bottom: compact ? '105px' : narrow ? '210px' : '155px',
          left: window.innerWidth < 1000 ? '20px' : '112px',
          right: narrow ? '20px' : '50px',
        },
        minZoom: 0.04,
        maxZoom: 1,
        duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 430,
        interpolate: 'smooth',
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [importFocus, flow])
  useEffect(() => {
    setHover('')
    setMoving({})
    setContextMenu(undefined)
  }, [a.brain, a.canvas?.canvas_id, a.filter, a.reviewMode])
  const focusTick = review?.focusTick ?? 0
  const lastFocusTick = useRef(focusTick)
  useEffect(() => {
    if (!a.reviewMode || !a.reviewSession) return
    const manualRecenter = focusTick !== lastFocusTick.current
    lastFocusTick.current = focusTick
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const duration = reduced ? 0 : 350
    if (fullPreview) {
      if (!manualRecenter) return
      const frame = requestAnimationFrame(() => {
        void flow.fitView({ padding: 0.14, minZoom: 0.2, maxZoom: 1, duration })
      })
      return () => cancelAnimationFrame(frame)
    }
    if (a.reviewSession.status === 'completed') {
      const frame = requestAnimationFrame(() => {
        void flow.fitView({
          nodes: a.reviewSession!.node_ids.map((id) => ({ id })),
          padding: 0.18,
          minZoom: 0.35,
          maxZoom: 0.95,
          duration,
        })
      })
      return () => cancelAnimationFrame(frame)
    }
    if ((!a.reviewAutoFocus && !manualRecenter) || !a.reviewCurrentId || !oneHopIds.size) return
    const frame = requestAnimationFrame(() => {
      void flow.fitView({
        nodes: [...oneHopIds].map((id) => ({ id })),
        padding: 0.18,
        minZoom: 0.7,
        maxZoom: 0.95,
        duration,
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [
    a.reviewMode,
    a.reviewAutoFocus,
    a.reviewCurrentId,
    a.reviewSession?.status,
    a.reviewSession?.plan_id,
    oneHopIds,
    focusTick,
    fullPreview,
    flow,
  ])
  const reviewSession = a.reviewMode ? a.reviewSession : null
  const reviewCompleted = reviewSession?.status === 'completed'
  const reviewPathIds = useMemo(() => new Set(reviewSession?.node_ids ?? []), [reviewSession?.node_ids])
  const reviewPathIndex = useMemo(
    () => new Map((reviewSession?.node_ids ?? []).map((id, i) => [id, i])),
    [reviewSession?.node_ids],
  )
  const linkedEdgeId = a.reviewMode ? review?.highlightedEdgeId : undefined
  const linkedNodeId = a.reviewMode ? review?.highlightedNodeId : undefined
  const highlight = new Set(
    a.reviewMode
      ? reviewCompleted
        ? [...reviewPathIds]
        : a.reviewCurrentId
          ? [a.reviewCurrentId]
          : []
      : a.selection.length
        ? a.selection
        : hover
          ? [hover]
          : [],
  )
  const neighbors = new Set(highlight)
  const draftIds = new Set(a.brain ? [] : a.drafts.map((c) => c.id))
  const planIds = a.reviewMode
    ? new Map((reviewSession?.node_ids ?? []).map((id, i) => [id, i + 1]))
    : new Map(a.plan.map((s, i) => [s.concept_id, i + 1]))
  const links: Link[] = a.edges.map((e) => {
    const imported = !a.reviewMode && a.imports.highlights.edges.has(e.id)
    const paired = a.reviewMode
      ? reviewCompleted
        ? reviewPathIds.has(e.source) && reviewPathIds.has(e.target)
        : highlight.has(e.source) || highlight.has(e.target)
      : highlight.has(e.source) || highlight.has(e.target)
    if (paired) {
      neighbors.add(e.source)
      neighbors.add(e.target)
    }
    const isLinkedEdge = !!linkedEdgeId && e.id === linkedEdgeId
    const reviewPathEdge =
      a.reviewMode &&
      reviewPathIds.has(e.source) &&
      reviewPathIds.has(e.target) &&
      !['compare', 'contrast', 'cross'].includes(e.relation_type)
    const lit =
      imported ||
      isLinkedEdge ||
      (a.reviewMode ? (reviewCompleted || fullPreview) && reviewPathEdge : false) ||
      (!a.reviewMode &&
        planIds.has(e.source) &&
        planIds.has(e.target) &&
        !['compare', 'contrast', 'cross'].includes(e.relation_type))
    const dim = a.reviewMode
      ? linkedEdgeId
        ? !isLinkedEdge
        : fullPreview
          ? !(paired || reviewPathEdge)
          : !paired
      : highlight.size > 0 && !paired && !imported
    const emphasis = ['compare', 'contrast', 'cause', 'causal'].includes(e.relation_type)
    const color =
      isLinkedEdge || paired || lit
        ? 'var(--accent)'
        : emphasis
          ? 'var(--violet)'
          : e.relation_type === 'cross'
            ? 'var(--accent)'
            : 'var(--wire)'
    const route = routes.get(e.id)!
    const toggle = () =>
      setCollapsed((prev) => (prev.includes(e.id) ? prev.filter((id) => id !== e.id) : [...prev, e.id]))
    const edgeOpacity = a.reviewMode
      ? isLinkedEdge
        ? 1
        : linkedEdgeId
          ? paired
            ? 0.3
            : 0.14
          : paired
            ? 1
            : fullPreview && reviewPathEdge
              ? 0.65
              : 0.2
      : dim
        ? 0.25
        : a.brain && !highlight.size && !lit
          ? 0.35
          : 1
    return {
      id: e.id,
      type: 'link',
      className: imported ? 'imported' : undefined,
      source: e.source,
      target: e.target,
      sourceHandle: route.sourceHandle,
      targetHandle: route.targetHandle,
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 13, height: 13 },
      animated: isLinkedEdge || paired || lit,
      zIndex: isLinkedEdge ? 5 : paired || imported ? 1 : 0,
      style: {
        stroke: color,
        strokeWidth: isLinkedEdge ? 3.2 : paired || lit ? 2.3 : 1.6,
        opacity: edgeOpacity,
        strokeDasharray:
          isLinkedEdge || paired || lit ? '7 5' : e.relation_type === 'cross' ? '6 6' : undefined,
      },
      data: {
        app: a,
        edge: e,
        dim,
        compact: collapsed.includes(e.id),
        toggle,
        route,
        paired: isLinkedEdge || paired || imported,
        showLabel: a.reviewMode
          ? isLinkedEdge || (!linkedEdgeId && paired)
          : paired || imported || (!dim && a.edges.length <= 12),
      },
      selectable: false,
    }
  })
  const nodes: CardNode[] = a.concepts.map((c) => {
    const isLinkedTarget = !!linkedNodeId && c.id === linkedNodeId
    const reviewOpacity = isLinkedTarget
      ? 1
      : linkedNodeId
        ? c.id === a.reviewCurrentId
          ? 1
          : neighbors.has(c.id)
            ? 0.52
            : 0.18
        : neighbors.has(c.id)
          ? 1
          : fullPreview && reviewPathIds.has(c.id)
            ? 0.72
            : 0.2
    return {
      id: c.id,
      type: 'card',
      position: pos[c.id],
      selected: a.reviewMode ? a.reviewCurrentId === c.id : a.selection.includes(c.id),
      ...nodeSize,
      measured: nodeSize,
      handles: nodeHandles,
      ariaLabel: c.title,
      style: {
        opacity: a.reviewMode
          ? reviewOpacity
          : highlight.size && !neighbors.has(c.id)
            ? a.focus === a.current?.id
              ? 0.15
              : 0.4
            : 1,
      },
      data: {
        app: a,
        c,
        draft: draftIds.has(c.id),
        active: !a.reviewMode && a.current === c,
        step: planIds.get(c.id) ?? 0,
        linked: isLinkedTarget,
      },
    }
  })
  const hoverPreview = a.reviewMode && hover && hover !== a.reviewCurrentId ? a.all.get(hover) : undefined
  const pending = a.pending
  const groups = new Map<string, XYPosition>()
  if (a.brain)
    for (const c of a.concepts) {
      const p = pos[c.id],
        old = groups.get(c.domain_tag)
      if (!old || old.y > p.y || (old.y === p.y && old.x > p.x)) groups.set(c.domain_tag, p)
    }
  function connect(source: string, target: string) {
    if (source === target || !pos[source] || !pos[target] || a.busy) return
    a.setPending({
      source,
      target,
      x: (pos[source].x + pos[target].x + cardWidth) / 2,
      y: (pos[source].y + pos[target].y + cardHeight) / 2,
    })
  }
  return (
    <main
      className={
        'board tool-' +
        effectiveTool +
        (a.spacePan ? ' space-pan' : '') +
        (a.reviewMode ? ' review-board' : '')
      }
      ref={ref}
      onMouseDown={(e) => {
        // Prevent browser autoscroll icon on Windows when panning with middle button.
        if (e.button === 1) e.preventDefault()
      }}
      onAuxClick={(e) => {
        if (e.button === 1) e.preventDefault()
      }}
    >
      <ReactFlow<CardNode, Link>
        nodes={nodes}
        edges={links}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        minZoom={0.04}
        proOptions={{ hideAttribution: true }}
        connectionLineType={ConnectionLineType.SmoothStep}
        maxZoom={2.4}
        deleteKeyCode={null}
        panActivationKeyCode={null}
        elementsSelectable={effectiveTool !== 'hand'}
        zoomOnDoubleClick={false}
        connectionMode={ConnectionMode.Loose}
        connectionRadius={34}
        nodesDraggable={!a.reviewMode && effectiveTool !== 'hand'}
        nodesConnectable={!a.reviewMode && !a.busy && effectiveTool !== 'hand' && viewportWidth >= 1000}
        selectionOnDrag={!a.reviewMode && effectiveTool === 'select'}
        selectionMode={SelectionMode.Partial}
        panOnDrag={effectiveTool === 'select' ? [1] : [0, 1]}
        multiSelectionKeyCode={['Control', 'Meta', 'Shift']}
        selectNodesOnDrag={false}
        onNodeClick={(e, n) => {
          setContextMenu(undefined)
          if (a.reviewMode) {
            const idx = reviewPathIndex.get(n.id)
            if (idx !== undefined) {
              if (review?.onJumpStep) review.onJumpStep(idx)
              else a.reviewJump(idx)
            }
            return
          }
          if (e.shiftKey || e.ctrlKey || e.metaKey) return
          if (effectiveTool === 'analogy' || effectiveTool === 'ask') a.action(n.id, effectiveTool)
          else if (effectiveTool !== 'hand') a.select(n.id)
        }}
        onNodeDoubleClick={(_, n) => {
          setContextMenu(undefined)
          if (effectiveTool === 'hand') return
          if (!a.busy && window.innerWidth >= 1000 && !window.matchMedia('(pointer: coarse)').matches)
            a.editConcept(n.data.c)
        }}
        onNodeContextMenu={(e, n) => {
          if (a.reviewMode) {
            e.preventDefault()
            return
          }
          e.preventDefault()
          a.setPending(undefined)
          if (!a.selection.includes(n.id)) a.select(n.id, 'summary', a.open)
          setContextMenu({ kind: 'node', x: e.clientX, y: e.clientY, id: n.id })
        }}
        onNodeMouseEnter={(_, n) => {
          if (a.brain || a.reviewMode) setHover(n.id)
        }}
        onNodeMouseLeave={() => setHover('')}
        onPaneClick={() => {
          setContextMenu(undefined)
          if (a.reviewMode) return
          a.setPending(undefined)
          a.setSelected([])
          if (a.focus) {
            a.setFocus('')
            a.fit()
          }
        }}
        onPaneContextMenu={(e) => {
          e.preventDefault()
          if (a.reviewMode) return
          a.setPending(undefined)
          setContextMenu({ kind: 'pane', x: e.clientX, y: e.clientY })
        }}
        onConnect={({ source, target }) => {
          if (!a.reviewMode) connect(source, target)
        }}
        onConnectEnd={(event, state) => {
          if (a.reviewMode || state.isValid || !state.fromNode) return
          const point = 'changedTouches' in event ? event.changedTouches[0] : event
          const card = document
            .elementFromPoint(point.clientX, point.clientY)
            ?.closest<HTMLElement>('.react-flow__node')
          if (card?.dataset.id) connect(state.fromNode.id, card.dataset.id)
        }}
        onEdgeClick={(_, e) => {
          setContextMenu(undefined)
          if (!a.reviewMode) a.inspect(e.data!.edge)
        }}
        onEdgeContextMenu={(e, edge) => {
          e.preventDefault()
          if (a.reviewMode) return
          a.setPending(undefined)
          setContextMenu({ kind: 'edge', x: e.clientX, y: e.clientY, edge: edge.data!.edge })
        }}
        isValidConnection={(conn) => !a.reviewMode && conn.source !== conn.target}
        onNodesChange={(changes) => {
          if (a.reviewMode) return
          const moves: Record<string, XYPosition> = {},
            final: Record<string, XYPosition> = {}
          const selection = changes.filter((c) => c.type === 'select')
          for (const c of changes)
            if (c.type === 'position' && c.position) {
              if (c.dragging) moves[c.id] = c.position
              else final[c.id] = c.position
            }
          if (Object.keys(moves).length) {
            setContextMenu(undefined)
            setMoving(moves)
          }
          if (Object.keys(final).length) {
            a.move(project(final, portrait, true))
            setMoving({})
          }
          if (selection.length)
            a.setSelected((prev) => {
              const s = new Set(prev)
              for (const c of selection)
                if (c.selected) s.add(c.id)
                else s.delete(c.id)
              return [...s]
            })
        }}
      >
        <Background gap={22} size={1.12} color="var(--grid)" />
        {!a.reviewMode && a.mapOpen && width >= 690 && a.ids.length > 0 && (
          <MiniMap
            pannable
            zoomable
            ariaLabel="画布缩略图"
            nodeBorderRadius={20}
            offsetScale={12}
            nodeColor={(n) => (n.selected ? 'var(--accent)' : 'var(--mini)')}
            maskColor="var(--mini-mask)"
            maskStrokeColor="var(--mini-stroke)"
            maskStrokeWidth={2}
          />
        )}
        <ViewportPortal>
          {[...groups].map(([name, p]) =>
            a.reviewMode ? (
              <div className="domain review-domain-label" key={name} style={{ left: p.x, top: p.y - 42 }}>
                <span>{name}</span>
              </div>
            ) : (
              <button
                type="button"
                className="domain nodrag nopan"
                key={name}
                title={`点击重命名或合并领域「${name}」`}
                disabled={!!a.busy}
                style={{ left: p.x, top: p.y - (a.current?.domain_tag === name ? 94 : 42) }}
                onClick={() => a.renameDomain(name)}
              >
                <span>{name}</span>
                <PenLine size={13} className="domain-edit-icon" />
              </button>
            ),
          )}
          {!a.reviewMode && pending && (
            <div className="connect-menu surface nodrag nopan" style={{ left: pending.x, top: pending.y }}>
              <button onClick={() => a.compare(pending.source, pending.target, 'compare')}>
                <ArrowLeftRight />
                对比异同
              </button>
              <button onClick={() => a.compare(pending.source, pending.target, 'cause')}>
                <GitFork />
                推导因果
              </button>
              <button className="direct-link" onClick={() => a.connectDirect(pending.source, pending.target)}>
                <Link2 />
                直接连线
              </button>
              <IconButton label="取消连线" onClick={() => a.setPending(undefined)}>
                <X />
              </IconButton>
            </div>
          )}
        </ViewportPortal>
      </ReactFlow>
      {!a.reviewMode && width >= 690 && a.ids.length > 0 && (
        <IconButton
          className={'map-toggle surface' + (a.mapOpen ? ' expanded' : '')}
          label={a.mapOpen ? '折叠小地图' : '展开小地图'}
          title={a.mapOpen ? '折叠小地图 (M)' : '展开小地图 (M)'}
          onClick={() => a.setMapOpen(!a.mapOpen)}
        >
          {a.mapOpen ? <ChevronsDown /> : <MapIcon />}
        </IconButton>
      )}
      {!a.reviewMode ? (
        <>
          <Toolbar app={a} />
          <ContextMenu app={a} menu={contextMenu} close={closeContextMenu} />
          <ImportToast app={a} />
        </>
      ) : (
        <>
          {hoverPreview && (
            <div className="review-hover-preview surface" role="status" aria-live="polite">
              <div className="review-hover-head">
                <i className={'dot ' + hoverPreview.mastery} />
                <strong className="truncate">
                  <TechnicalText text={hoverPreview.title} inline />
                </strong>
                {reviewPathIndex.has(hoverPreview.id) && (
                  <span>第 {reviewPathIndex.get(hoverPreview.id)! + 1} 步 · 点击跳转</span>
                )}
              </div>
              <p className="review-hover-summary">
                <TechnicalText text={hoverPreview.summary} inline />
              </p>
            </div>
          )}
        </>
      )}
      {!nodes.length && (
        <div className="empty-board">
          <h2>{a.brain ? '没有符合条件的概念' : a.canvas ? '从一个问题开始' : '从一段学习资料开始'}</h2>
          <p>
            {a.brain
              ? '切换筛选条件，或从学习画布沉淀概念。'
              : a.canvas
                ? '从对话中提炼概念，或导入资料生成第一组卡片。'
                : '粘贴文本，自动拆解概念和它们之间的关系。'}
          </p>
          {a.brain ? (
            <button
              className="btn"
              onClick={() => (a.filter === 'all' && a.canvas ? a.switchTo(a.canvas.canvas_id) : a.reset())}
            >
              {a.filter === 'all' && a.canvas ? '返回画布' : '查看全部'}
            </button>
          ) : (
            <div className="flex flex-wrap justify-center gap-2">
              {a.canvas ? (
                !(a.open && a.tab === 'chat') && (
                  <button className="btn primary" onClick={() => a.chat.discuss()}>
                    <MessagesSquare />
                    开始探索
                  </button>
                )
              ) : (
                <button className="btn" disabled={!!a.busy} onClick={a.createBlank}>
                  <SquarePlus />
                  新建空白画布
                </button>
              )}
              <button
                className={a.canvas ? 'btn' : 'btn primary'}
                disabled={!!a.busy}
                onClick={() => a.setModal({ type: 'import' })}
              >
                <Plus />
                导入资料
              </button>
            </div>
          )}
        </div>
      )}
    </main>
  )
}
