import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ReactFlowProvider, useReactFlow, useViewport } from '@xyflow/react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Award,
  BrainCircuit,
  Check,
  Compass,
  Crosshair,
  Eye,
  EyeOff,
  GitFork,
  Lightbulb,
  Link2,
  LoaderCircle,
  Maximize2,
  MessageCircleQuestion,
  MessagesSquare,
  Minus,
  NotebookPen,
  Paperclip,
  PenLine,
  Plus,
  RefreshCw,
  SendHorizontal,
  Sparkles,
  Square,
  Tag,
  TrendingUp,
  X,
} from 'lucide-react'
import { api } from './api'
import { Board, type ReviewBoardOptions } from './Board'
import { levels, type Controller } from './controller'
import { uid, type Concept, type Mastery, type SocraticLog } from './model'
import { summarizeReview } from './review'
import { TechnicalText } from './TechnicalText'
import { IconButton } from './ui'
import './review.css'

type TempTurn = { id: string; role: 'user' | 'assistant'; content: string }
type HoveredRelation = { edgeId: string; nodeId: string }

function ReviewHeader({ app: a }: { app: Controller }) {
  const session = a.reviewSession!
  const total = session.node_ids.length
  const completed = new Set(session.completed_node_ids)
  const completedCount = session.node_ids.filter((id) => completed.has(id)).length
  const isDone = session.status === 'completed'
  const [hovered, setHovered] = useState<{ id: string; x: number }>()
  const stepMap = useMemo(() => new Map(session.steps.map((s) => [s.concept_id, s])), [session.steps])

  const track = useRef<HTMLElement>(null)
  useEffect(() => {
    setHovered(undefined)
    track.current
      ?.querySelector('[aria-current="step"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [session.current_index, session.status, session.plan_id])

  const hoveredConcept = hovered ? a.all.get(hovered.id) : undefined
  const hoveredMeta = hovered ? stepMap.get(hovered.id) : undefined
  const hoveredIndex = hovered ? session.node_ids.indexOf(hovered.id) : -1
  const showTooltip = !!hovered && !!hoveredConcept && (isDone || hoveredIndex !== session.current_index)

  function enterStep(id: string, isCurrent: boolean, target: HTMLElement) {
    if (isCurrent) {
      setHovered(undefined)
      return
    }
    const rect = target.getBoundingClientRect()
    const half = 148
    const center = rect.left + rect.width / 2
    const x = Math.max(half, Math.min(window.innerWidth - half, center))
    setHovered({ id, x })
  }

  return (
    <header className="review-topbar">
      <div className="review-topbar-left">
        <button type="button" className="btn review-exit" onClick={a.exitReview}>
          <ArrowLeft size={16} />
          <span>退出复习</span>
        </button>
        <span className="divider" />
        <strong className="review-canvas-title truncate">
          {a.brain ? '知识大脑' : (a.canvas?.title ?? '复习模式')}
        </strong>
      </div>

      <nav
        ref={track}
        className="review-track"
        onScroll={() => setHovered(undefined)}
        aria-label="复习进度节点"
        onMouseLeave={() => setHovered(undefined)}
      >
        {session.node_ids.map((id, i) => {
          const c = a.all.get(id)
          if (!c) return null
          const isCurrent = !isDone && i === session.current_index
          const isStepDone = completed.has(id)
          return (
            <div className="review-track-item" key={id}>
              {i > 0 && <span className={'review-track-line' + (isStepDone ? ' done' : '')} />}
              <div className="review-step-wrap">
                <button
                  type="button"
                  className={'review-step-pill' + (isCurrent ? ' current' : '') + (isStepDone ? ' done' : '')}
                  disabled={!!a.busy}
                  aria-current={isCurrent ? 'step' : undefined}
                  aria-label={`第 ${i + 1} 步：${c.title}（${levels[c.mastery]}）`}
                  onClick={() => {
                    setHovered(undefined)
                    a.reviewJump(i)
                  }}
                  onMouseEnter={(e) => enterStep(id, isCurrent, e.currentTarget)}
                  onMouseLeave={() => setHovered((cur) => (cur?.id === id ? undefined : cur))}
                  onFocus={(e) => enterStep(id, isCurrent, e.currentTarget)}
                  onBlur={() => setHovered((cur) => (cur?.id === id ? undefined : cur))}
                >
                  <span className={'review-step-dot ' + c.mastery}>
                    {isStepDone ? <Check size={12} strokeWidth={2.6} /> : i + 1}
                  </span>
                  {isCurrent && (
                    <span className="review-step-name truncate">
                      <TechnicalText text={c.title} inline />
                    </span>
                  )}
                </button>
              </div>
            </div>
          )
        })}
      </nav>

      {showTooltip && hoveredConcept && (
        <div className="review-step-tooltip surface" role="tooltip" style={{ left: hovered.x + 'px' }}>
          <div className="review-step-tooltip-head">
            <i className={'dot ' + hoveredConcept.mastery} />
            <strong className="truncate">
              <TechnicalText text={hoveredConcept.title} inline />
            </strong>
            <span>{levels[hoveredConcept.mastery]}</span>
          </div>
          {hoveredMeta?.reason && (
            <div className="review-step-tooltip-reason">
              <TechnicalText text={hoveredMeta.reason} inline />
            </div>
          )}
        </div>
      )}

      <div className="review-topbar-right">
        <span className="review-progress-text">
          {isDone
            ? `已完成 · ${completedCount} / ${total}`
            : `第 ${session.current_index + 1} / ${total} 步 · 已复习 ${completedCount}`}
        </span>
        {a.busy && !(a.busy.name === '复习追问' && a.reviewChatOpen) ? (
          <button type="button" className="btn small" onClick={a.cancel} title={a.busy.name}>
            <LoaderCircle size={14} className="animate-spin" />
            取消生成
          </button>
        ) : (
          <button
            type="button"
            aria-label="自动聚焦"
            className={'review-toggle' + (a.reviewAutoFocus ? ' on' : '')}
            aria-pressed={a.reviewAutoFocus}
            title="切换步骤时自动居中聚焦当前概念"
            onClick={() => a.setReviewAutoFocus(!a.reviewAutoFocus)}
          >
            <Crosshair size={14} />
            <span>自动聚焦</span>
          </button>
        )}
      </div>
    </header>
  )
}

function ReviewSocraticItem({
  app: a,
  c,
  q,
  answer,
  setAnswer,
}: {
  app: Controller
  c: Concept
  q: SocraticLog
  answer: string
  setAnswer: (v: string) => void
}) {
  function submit() {
    if (answer.trim() && !a.busy) {
      a.evaluate(c, q, answer.trim())
    }
  }
  const suggestion = q.suggested_mastery
  return (
    <div className="question">
      <div className="question-copy">
        <TechnicalText text={q.question} />
      </div>
      {q.answer ? (
        <div className="dialogue">
          <div className="my-answer">
            <TechnicalText text={q.answer} />
          </div>
          {q.feedback && <TechnicalText text={q.feedback} />}
          {suggestion && suggestion !== c.mastery && (
            <button type="button" className="btn small" onClick={() => a.updateMastery(c, suggestion)}>
              <i className={'dot ' + suggestion} />
              采纳建议，改为{levels[suggestion]}
            </button>
          )}
        </div>
      ) : (
        <div className="answer-box">
          <textarea
            readOnly={!!a.busy}
            value={answer}
            rows={2}
            placeholder="写下你的推理与回答…"
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit()
            }}
          />
          <div className="flex justify-between items-center">
            <span>Ctrl + Enter 提交</span>
            <IconButton label="提交回答" disabled={!answer.trim() || !!a.busy} onClick={submit}>
              <SendHorizontal size={16} />
            </IconButton>
          </div>
        </div>
      )}
    </div>
  )
}

function ReviewChatDrawer({ app: a, concept: c }: { app: Controller; concept: Concept }) {
  const [threads, setThreads] = useState<Record<string, TempTurn[]>>({})
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const draft = drafts[c.id] ?? ''
  function setDraft(text: string) {
    setDrafts((prev) => ({ ...prev, [c.id]: text }))
  }
  const [pendingUser, setPendingUser] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const turns = threads[c.id] ?? []

  useEffect(() => {
    if (a.reviewChatOpen) inputRef.current?.focus()
  }, [a.reviewChatOpen, c.id])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns.length, pendingUser, a.busy?.stream, a.reviewChatOpen, c.id])

  if (!a.reviewChatOpen) return null

  const starters = [
    `用更通俗的例子解释「${c.title}」`,
    `「${c.title}」最容易混淆的边界是什么？`,
    `结合当前画布，出个场景题考考我`,
  ]

  function appendToNote(text: string) {
    const clean = text.trim()
    if (!clean) return
    if (a.reviewNote?.nodeId === c.id) {
      const previous = a.reviewNote.text.trimEnd()
      if (('\n\n' + previous + '\n\n').includes('\n\n' + clean + '\n\n'))
        return a.notify('这段内容已在笔记草稿中')
      a.setReviewNote({ nodeId: c.id, text: previous ? previous + '\n\n' + clean : clean })
      a.notify('已加入当前笔记草稿，保存笔记后生效')
      return
    }
    let added = false
    a.updateConcept(c.id, (latest) => {
      if (('\n\n' + latest.notes.trim() + '\n\n').includes('\n\n' + clean + '\n\n')) return {}
      added = true
      return { notes: latest.notes ? latest.notes + '\n\n' + clean : clean }
    })
    a.notify(added ? `已补充到「${c.title}」的笔记` : '这段内容已在笔记中')
  }

  async function send(text = draft) {
    const content = text.trim()
    if (!content || a.busy || pendingUser) return
    const userTurn: TempTurn = { id: uid(), role: 'user', content }
    const history = [...turns, userTurn]
    const canvasId = a.brain ? 'brain-review' : a.canvas.canvas_id
    setPendingUser(content)
    try {
      await a.run(
        '复习追问',
        c.title,
        c.id,
        (signal, write) =>
          api.chat(
            canvasId,
            history.map(({ role, content: body }) => ({ role, content: body })),
            a.concepts,
            [c.id],
            write,
            signal,
          ),
        ({ message }) => {
          if (content === draft.trim()) setDraft('')
          const reply: TempTurn = { id: message.id, role: 'assistant', content: message.content }
          setThreads((prev) => ({ ...prev, [c.id]: [...(prev[c.id] ?? []), userTurn, reply] }))
        },
      )
    } finally {
      setPendingUser(null)
    }
  }

  return (
    <aside className="review-chat-drawer surface" aria-label="追问当前概念">
      <div className="review-chat-head">
        <div className="flex items-center gap-2 min-w-0">
          <MessagesSquare size={17} className="accent" />
          <div className="min-w-0">
            <h3>追问当前概念</h3>
            <p className="truncate">已自动挂载：@{c.title}</p>
          </div>
        </div>
        <IconButton label="关闭追问抽屉" onClick={() => a.setReviewChatOpen(false)}>
          <X size={17} />
        </IconButton>
      </div>

      <div className="review-chat-body" ref={listRef}>
        {!turns.length && !pendingUser && (
          <div className="review-chat-starters">
            <p>追问只在本轮复习中保留。想留到下次看的内容，可以补充到当前概念的笔记。</p>
            {starters.map((q) => (
              <button key={q} type="button" disabled={!!a.busy} onClick={() => void send(q)}>
                <span>{q}</span>
                <ArrowRight size={14} />
              </button>
            ))}
          </div>
        )}
        {turns.map((m) => (
          <article key={m.id} className={'review-chat-msg ' + m.role}>
            <div className="review-chat-bubble">
              <TechnicalText text={m.content} />
            </div>
            {m.role === 'assistant' && (
              <button
                type="button"
                className="text-link review-chat-attach"
                onClick={() => appendToNote(m.content)}
              >
                <Paperclip size={13} />
                补充到当前节点笔记
              </button>
            )}
          </article>
        ))}
        {pendingUser && (
          <>
            <article className="review-chat-msg user">
              <div className="review-chat-bubble">
                <TechnicalText text={pendingUser} />
              </div>
            </article>
            <article className="review-chat-msg assistant">
              <div className="review-chat-bubble">
                {a.busy?.stream ? (
                  <TechnicalText text={a.busy.stream} />
                ) : (
                  <span className="flex items-center gap-2 muted">
                    <LoaderCircle size={14} className="animate-spin" />
                    正在思考…
                  </span>
                )}
              </div>
            </article>
          </>
        )}
      </div>

      <div className="review-chat-composer">
        <textarea
          ref={inputRef}
          rows={2}
          disabled={!!pendingUser}
          placeholder={`围绕「${c.title}」输入问题，Enter 发送`}
          value={pendingUser ? '' : draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              a.setReviewChatOpen(false)
              return
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <div className="review-chat-composer-bar">
          <span>Shift + Enter 换行</span>
          {pendingUser ? (
            <button type="button" className="btn small" onClick={a.cancel}>
              <Square size={11} fill="currentColor" />
              取消
            </button>
          ) : (
            <button
              type="button"
              className="review-chat-send"
              aria-label="发送追问"
              disabled={!draft.trim() || !!a.busy}
              onClick={() => void send()}
            >
              <ArrowUp size={16} />
            </button>
          )}
        </div>
      </div>
    </aside>
  )
}

function ReviewSummary({ app: a }: { app: Controller }) {
  const session = a.reviewSession!
  const summary = useMemo(() => summarizeReview(session, a.all), [session, a.all])
  const indexById = useMemo(() => new Map(session.node_ids.map((id, i) => [id, i])), [session.node_ids])

  return (
    <div className="review-stage-scroll">
      <div className="review-reading review-summary">
        <div className="review-summary-hero surface">
          <div className="review-summary-icon">
            <Award size={26} />
          </div>
          <h2>本轮复习完成</h2>
          <p>已完成全部步骤。你可以在拓扑图中回顾本轮路径。</p>
          <div className="review-summary-stats">
            <div>
              <strong>
                {summary.completedCount} / {summary.total}
              </strong>
              <span>已复习概念</span>
            </div>
            <div>
              <strong className="accent">+{summary.improved.length}</strong>
              <span>掌握度提升</span>
            </div>
            <div>
              <strong className="review-green">{summary.masteredCount}</strong>
              <span>当前已掌握</span>
            </div>
            <div>
              <strong className={summary.remainingWeak.length ? 'review-warn' : ''}>
                {summary.remainingWeak.length}
              </strong>
              <span>仍需巩固</span>
            </div>
          </div>
        </div>

        <section className="review-card surface">
          <div className="review-card-head">
            <h3>
              <TrendingUp size={17} className="accent" />
              掌握度变化明细
            </h3>
            <span className="muted">点击任意概念可跳回再看一遍</span>
          </div>
          <div className="review-delta-list">
            {summary.rows.map(({ concept, initial, current, delta }) => (
              <button
                key={concept.id}
                type="button"
                className="review-delta-row"
                onClick={() => {
                  const idx = indexById.get(concept.id)
                  if (idx !== undefined) a.reviewJump(idx)
                }}
              >
                <span className="review-delta-title truncate">
                  <i className={'dot ' + current} />
                  <TechnicalText text={concept.title} inline />
                </span>
                <span className="review-delta-transition">
                  <em className={'badge-' + initial}>{levels[initial]}</em>
                  <ArrowRight size={13} />
                  <em className={'badge-' + current}>{levels[current]}</em>
                </span>
                <span className={'review-delta-tag ' + (delta > 0 ? 'up' : delta < 0 ? 'down' : 'same')}>
                  {delta > 0 ? '↑ 提升' : delta < 0 ? '待强化' : '保持'}
                </span>
              </button>
            ))}
          </div>
        </section>

        {summary.remainingWeak.length > 0 && (
          <section className="review-card review-weak-callout surface">
            <h3>仍处于薄弱 / 模糊的概念（{summary.remainingWeak.length} 个）</h3>
            <div className="review-weak-chips">
              {summary.remainingWeak.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="review-weak-chip"
                  onClick={() => {
                    const idx = indexById.get(c.id)
                    if (idx !== undefined) a.reviewJump(idx)
                  }}
                >
                  <i className={'dot ' + c.mastery} />
                  <span>{c.title}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="review-summary-actions">
          {summary.remainingWeak.length > 0 && (
            <button
              type="button"
              className="btn primary"
              disabled={!!a.busy}
              onClick={() => a.replanWeakFromReview(summary.remainingWeak)}
            >
              {a.busy ? <LoaderCircle size={16} className="animate-spin" /> : <RefreshCw size={16} />}
              针对剩余薄弱点重新规划
            </button>
          )}
          {!a.brain && (
            <button
              type="button"
              className={summary.remainingWeak.length ? 'btn' : 'btn primary'}
              disabled={!!a.busy || !a.drafts.length}
              onClick={a.consolidateFromReview}
            >
              <BrainCircuit size={16} />
              {a.drafts.length ? `沉淀最新状态至知识大脑 (${a.drafts.length})` : '已同步至大脑'}
            </button>
          )}
          <button type="button" className="btn" onClick={a.exitReview}>
            <ArrowLeft size={16} />
            返回编辑模式
          </button>
        </div>
      </div>
    </div>
  )
}

function ReviewStage({ app: a }: { app: Controller }) {
  const session = a.reviewSession!
  const currentId = session.node_ids[session.current_index]
  const concept = a.all.get(currentId)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const editingNotes = a.reviewNote?.nodeId === currentId
  const noteDraft = a.reviewNote?.text ?? ''
  function setNoteDraft(text: string) {
    a.setReviewNote({ nodeId: currentId, text })
  }

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTo({ top: 0, behavior: 'instant' })
  }, [currentId])

  if (!concept) return null
  const c = concept

  const stepMeta = session.steps.find((s) => s.concept_id === currentId)
  const masked = a.reviewMaskMode && !a.reviewRevealed
  const streamingAnalogy = a.busy?.target === c.id && a.busy.name === '生成类比'

  function reveal() {
    if (masked) a.setReviewRevealed(true)
  }

  function startNoteEdit() {
    setNoteDraft(c.notes)
  }

  function saveNotes() {
    a.updateConcept(c.id, { notes: noteDraft.trim() })
    a.setReviewNote(undefined)
    a.notify('笔记已保存')
  }

  return (
    <div className="review-stage-shell">
      <div className="review-stage-scroll" ref={scrollRef}>
        <div className="review-reading">
          <section className="review-guide surface" aria-label="本步复习目标">
            <div className="review-guide-head">
              <div className="review-guide-label">
                <Compass size={16} />
                <span>本步复习目标</span>
                {session.completed_node_ids.includes(concept.id) && (
                  <em className="review-done-pill">
                    <Check size={12} /> 本轮已复习
                  </em>
                )}
              </div>
              {stepMeta && <em className="review-priority">优先级 P{stepMeta.priority}</em>}
            </div>
            <div className="review-guide-body">
              <TechnicalText text={stepMeta?.reason || '回顾该概念的定义、前置联系与易错边界。'} />
            </div>
          </section>

          <section className="review-card review-concept surface">
            <div className="review-concept-head">
              <div className="min-w-0">
                <h2>
                  <TechnicalText text={concept.title} inline />
                </h2>
                <div className="review-concept-meta">
                  <span className={'review-mastery-pill ' + concept.mastery}>
                    <i className={'dot ' + concept.mastery} />
                    {levels[concept.mastery]}
                  </span>
                  {concept.domain_tag && (
                    <span className="review-domain-pill">
                      <Tag size={13} />
                      {concept.domain_tag}
                    </span>
                  )}
                </div>
              </div>
              <div className="review-concept-actions">
                <button
                  type="button"
                  className={'review-toggle review-ask-btn' + (a.reviewChatOpen ? ' on' : '')}
                  aria-label="追问当前概念"
                  aria-pressed={a.reviewChatOpen}
                  title="打开临时抽屉围绕当前概念追问"
                  onClick={() => a.setReviewChatOpen(!a.reviewChatOpen)}
                >
                  <MessagesSquare size={14} />
                  <span>
                    追问<span className="review-ask-detail">当前概念</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={'review-toggle' + (a.reviewMaskMode ? ' on' : '')}
                  aria-label="遮罩自测"
                  aria-pressed={a.reviewMaskMode}
                  title="开启后模糊遮罩定义与类比，按 Space 或点击揭晓答案"
                  onClick={(e) => {
                    const next = !a.reviewMaskMode
                    a.setReviewMaskMode(next)
                    a.setReviewRevealed(!next)
                    e.currentTarget.blur()
                  }}
                >
                  {a.reviewMaskMode ? <EyeOff size={14} /> : <Eye size={14} />}
                  <span>遮罩自测</span>
                </button>
              </div>
            </div>

            <div
              className={'recall-wrap' + (masked ? ' is-masked' : '')}
              onClick={reveal}
              role={masked ? 'button' : undefined}
              tabIndex={masked ? 0 : undefined}
              aria-label={masked ? '点击揭晓概念定义' : undefined}
              onKeyDown={(e) => {
                if (masked && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  reveal()
                }
              }}
            >
              <div className="recall-content">
                <TechnicalText text={concept.summary} />
              </div>
              {masked && (
                <div className="recall-veil">
                  <span>先在脑中复述定义 · 点击或按 Space 揭晓</span>
                </div>
              )}
            </div>
          </section>

          {concept.analogies.length > 0 || streamingAnalogy ? (
            <section className="review-card surface">
              <div className="review-card-head">
                <h3>
                  <Lightbulb size={17} className="blue" />
                  类比理解
                  <span className="counter">{concept.analogies.length}</span>
                </h3>
                <button
                  type="button"
                  className="btn small"
                  disabled={!!a.busy}
                  onClick={() => a.action(concept.id, 'analogy')}
                >
                  {streamingAnalogy ? (
                    <LoaderCircle size={14} className="animate-spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  生成类比
                </button>
              </div>
              {streamingAnalogy && a.busy?.stream && (
                <div className="analogy-paper review-stream-box">
                  <TechnicalText text={a.busy.stream} />
                </div>
              )}
              <div
                className={'recall-wrap' + (masked && concept.analogies.length ? ' is-masked' : '')}
                onClick={reveal}
              >
                <div className="recall-content review-stack">
                  {[...concept.analogies].reverse().map((item) => (
                    <div className="analogy-paper" key={item.id}>
                      <TechnicalText text={item.analogy} />
                      {item.counterexample && (
                        <div className="limit">
                          <b>类比边界</b>
                          <TechnicalText text={item.counterexample} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                {masked && concept.analogies.length > 0 && (
                  <div className="recall-veil">
                    <span>点击或按 Space 揭晓类比</span>
                  </div>
                )}
              </div>
            </section>
          ) : (
            <section className="review-empty-bar surface" aria-label="类比理解">
              <span className="review-empty-label">
                <Lightbulb size={16} className="blue" />
                <span>暂无类比理解</span>
              </span>
              <button
                type="button"
                className="btn small"
                disabled={!!a.busy}
                onClick={() => a.action(concept.id, 'analogy')}
              >
                <Sparkles size={14} />
                生成类比
              </button>
            </section>
          )}

          {concept.notes || editingNotes ? (
            <section className="review-card surface">
              <div className="review-card-head">
                <h3>
                  <NotebookPen size={17} />
                  我的笔记
                </h3>
                {!editingNotes && (
                  <button type="button" className="btn small" onClick={startNoteEdit}>
                    <PenLine size={14} />
                    编辑笔记
                  </button>
                )}
              </div>
              {editingNotes ? (
                <div className="review-note-editor">
                  <textarea
                    rows={5}
                    autoFocus
                    value={noteDraft}
                    placeholder="记录你的理解、公式推导或易错点（支持 Markdown 与 $LaTeX$）…"
                    onChange={(e) => setNoteDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveNotes()
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        a.setReviewNote(undefined)
                      }
                    }}
                  />
                  <div className="review-note-actions">
                    <span className="muted">Ctrl + Enter 保存</span>
                    <button type="button" className="btn small" onClick={() => a.setReviewNote(undefined)}>
                      取消
                    </button>
                    <button type="button" className="btn small primary" onClick={saveNotes}>
                      保存笔记
                    </button>
                  </div>
                </div>
              ) : (
                <div className="review-note-body" onDoubleClick={startNoteEdit}>
                  <TechnicalText text={concept.notes} />
                </div>
              )}
            </section>
          ) : (
            <section className="review-empty-bar surface" aria-label="我的笔记">
              <span className="review-empty-label">
                <NotebookPen size={16} className="muted" />
                <span>暂无笔记</span>
              </span>
              <button type="button" className="btn small" onClick={startNoteEdit}>
                <PenLine size={14} />
                添加笔记
              </button>
            </section>
          )}

          <section className="review-card review-socratic surface">
            <div className="review-card-head">
              <h3>
                <MessageCircleQuestion size={17} className="violet" />
                苏格拉底自测
                <span className="counter">{concept.socratic_logs.length}</span>
              </h3>
              <button
                type="button"
                className="btn small"
                disabled={!!a.busy}
                onClick={() => a.action(concept.id, 'ask')}
              >
                {a.busy?.target === concept.id && a.busy.name === '生成追问' ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <Plus size={14} />
                )}
                生成追问
              </button>
            </div>
            <div className="review-stack">
              {[...concept.socratic_logs].reverse().map((q) => (
                <ReviewSocraticItem
                  key={q.id}
                  app={a}
                  c={concept}
                  q={q}
                  answer={answers[currentId + ':' + q.id] ?? ''}
                  setAnswer={(value) => setAnswers((prev) => ({ ...prev, [currentId + ':' + q.id]: value }))}
                />
              ))}
              {!concept.socratic_logs.length && (
                <p className="muted">通过一道边界追问检验真实理解程度，点击「生成追问」开始自测。</p>
              )}
            </div>
          </section>
        </div>
      </div>

      <ReviewChatDrawer app={a} concept={concept} />
    </div>
  )
}

function ReviewFooter({ app: a, concept }: { app: Controller; concept: Concept }) {
  const session = a.reviewSession!
  const isFirst = session.current_index <= 0
  const isLast = session.node_ids.every((id) => id === concept.id || session.completed_node_ids.includes(id))
  const scoreLevels: { value: Mastery; label: string; key: string }[] = [
    { value: 'weak', label: '薄弱', key: '1' },
    { value: 'vague', label: '模糊', key: '2' },
    { value: 'mastered', label: '已掌握', key: '3' },
  ]
  return (
    <footer className="review-footer">
      <button type="button" className="btn" disabled={isFirst || !!a.busy} onClick={a.reviewPrev}>
        <ArrowLeft size={16} />
        上一个
      </button>

      <div className="review-mastery-wrap">
        <span className="review-mastery-label">掌握度：</span>
        <div className="review-mastery-bar" role="group" aria-label="快速评估掌握度">
          {scoreLevels.map(({ value, label, key }) => (
            <button
              key={value}
              type="button"
              className={concept.mastery === value ? 'active ' + value : value}
              aria-pressed={concept.mastery === value}
              title={`标为${label} (快捷键 ${key})`}
              onClick={() => a.updateMastery(concept, value)}
            >
              <i className={'dot ' + value} />
              <span>{label}</span>
              <kbd>{key}</kbd>
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        className="btn primary review-next-btn"
        disabled={!!a.busy}
        onClick={a.reviewCompleteStep}
      >
        {isLast ? (
          <>
            <Check size={16} />
            完成本次复习
          </>
        ) : (
          <>
            完成本步并继续
            <ArrowRight size={16} />
          </>
        )}
      </button>
    </footer>
  )
}

function ReviewTopoCardInner({
  app: a,
  review,
  onRecenter,
  onExpand,
}: {
  app: Controller
  review: ReviewBoardOptions
  onRecenter: () => void
  onExpand: () => void
}) {
  const flow = useReactFlow()
  const { zoom } = useViewport()
  return (
    <>
      <div className="review-topo-head">
        <div className="review-topo-title">
          <GitFork size={14} className="accent" />
          <span>拓扑位置</span>
          <span className="review-topo-zoom">{Math.round(zoom * 100)}%</span>
        </div>
        <div className="review-topo-actions">
          <IconButton
            className="review-topo-icon"
            label="缩小拓扑图"
            title="缩小"
            onClick={() => void flow.zoomOut({ duration: 160 })}
          >
            <Minus size={14} />
          </IconButton>
          <IconButton
            className="review-topo-icon"
            label="放大拓扑图"
            title="放大"
            onClick={() => void flow.zoomIn({ duration: 160 })}
          >
            <Plus size={14} />
          </IconButton>
          <IconButton
            className="review-topo-icon"
            label="重新居中聚焦"
            title="重新居中聚焦 1 跳邻域"
            onClick={onRecenter}
          >
            <Crosshair size={14} />
          </IconButton>
          <IconButton className="review-topo-icon" label="放大查看" title="放大查看全图" onClick={onExpand}>
            <Maximize2 size={14} />
          </IconButton>
        </div>
      </div>
      <div className="review-topo-canvas">
        <Board app={a} review={review} />
      </div>
    </>
  )
}

function ReviewRelationsCard({
  app: a,
  concept,
  hovered,
  onHover,
}: {
  app: Controller
  concept: Concept
  hovered?: HoveredRelation
  onHover: (next?: HoveredRelation) => void
}) {
  const session = a.reviewSession!
  const relatedEdges = useMemo(
    () => a.edges.filter((e) => e.source === concept.id || e.target === concept.id),
    [a.edges, concept.id],
  )
  const pathIndex = useMemo(() => new Map(session.node_ids.map((id, i) => [id, i])), [session.node_ids])

  return (
    <section className="review-relations-card surface" aria-label="关联概念与对比">
      <div className="review-relations-card-head">
        <h3>
          <Link2 size={16} className="violet" />
          关联概念与对比
          <span className="counter">{relatedEdges.length}</span>
        </h3>
      </div>
      <div className="review-relations-scroll" onMouseLeave={() => onHover(undefined)}>
        {relatedEdges.length > 0 ? (
          <div className="review-relations">
            {relatedEdges.map((edge) => {
              const otherId = edge.source === concept.id ? edge.target : edge.source
              const other = a.all.get(otherId)
              const source = a.all.get(edge.source)
              const target = a.all.get(edge.target)
              const jumpIdx = pathIndex.get(otherId)
              const linked = hovered?.edgeId === edge.id
              return (
                <div
                  className={'review-relation-item' + (linked ? ' linked' : '')}
                  key={edge.id}
                  onMouseEnter={() => onHover({ edgeId: edge.id, nodeId: otherId })}
                  onMouseLeave={() => onHover(undefined)}
                >
                  <div className="review-relation-head">
                    {other && <i className={'dot ' + other.mastery} title={levels[other.mastery]} />}
                    <span className="review-relation-pair">
                      <TechnicalText text={source?.title ?? ''} inline />
                      <em aria-hidden="true"> → </em>
                      <TechnicalText text={target?.title ?? ''} inline />
                    </span>
                  </div>
                  <div className="review-relation-meta">
                    <b className="violet">{edge.label}</b>
                    {other && jumpIdx !== undefined && (
                      <button
                        type="button"
                        className="text-link review-relation-jump"
                        onFocus={() => onHover({ edgeId: edge.id, nodeId: otherId })}
                        onBlur={() => onHover(undefined)}
                        onClick={() => {
                          onHover(undefined)
                          a.reviewJump(jumpIdx)
                        }}
                      >
                        跳至第 {jumpIdx + 1} 步
                      </button>
                    )}
                  </div>
                  {edge.comparison_note && (
                    <div className="markdown">
                      <TechnicalText text={edge.comparison_note} />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <p className="review-relations-empty muted">当前概念暂无直接关联关系。</p>
        )}
      </div>
    </section>
  )
}

function ReviewTopoModalInner({
  app: a,
  focusTick,
  onRecenter,
  onClose,
}: {
  app: Controller
  focusTick: number
  onRecenter: () => void
  onClose: () => void
}) {
  const flow = useReactFlow()
  const { zoom } = useViewport()
  return (
    <>
      <div className="review-topo-modal-head">
        <div className="review-topo-title">
          <GitFork size={16} className="accent" />
          <strong>{a.brain ? '知识大脑' : (a.canvas?.title ?? '复习图谱')} · 全图预览</strong>
          <span className="review-topo-zoom">{Math.round(zoom * 100)}%</span>
        </div>
        <div className="review-topo-modal-legend">
          {Object.entries(levels).map(([key, label]) => (
            <span key={key}>
              <i className={'dot ' + key} />
              {label}
            </span>
          ))}
        </div>
        <div className="review-topo-actions">
          <IconButton
            className="review-topo-icon"
            label="缩小全图"
            title="缩小"
            onClick={() => void flow.zoomOut({ duration: 160 })}
          >
            <Minus size={15} />
          </IconButton>
          <IconButton
            className="review-topo-icon"
            label="放大全图"
            title="放大"
            onClick={() => void flow.zoomIn({ duration: 160 })}
          >
            <Plus size={15} />
          </IconButton>
          <IconButton className="review-topo-icon" label="适应全图" title="适应全图" onClick={onRecenter}>
            <Crosshair size={15} />
          </IconButton>
          <IconButton className="review-topo-icon" label="关闭全图预览" title="关闭 (Esc)" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
      </div>
      <div className="review-topo-modal-body">
        <Board
          app={a}
          review={{
            fullPreview: true,
            focusTick,
            onJumpStep: (index) => {
              a.reviewJump(index)
              onClose()
            },
          }}
        />
      </div>
    </>
  )
}

function ReviewTopoModal({ app: a }: { app: Controller }) {
  const [modalFocusTick, setModalFocusTick] = useState(0)
  if (!a.reviewTopoOpen) return null
  const close = () => a.setReviewTopoOpen(false)
  return createPortal(
    <div
      className="review-topo-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="全图拓扑预览"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="review-topo-modal surface">
        <ReactFlowProvider>
          <ReviewTopoModalInner
            app={a}
            focusTick={modalFocusTick}
            onRecenter={() => setModalFocusTick((v) => v + 1)}
            onClose={close}
          />
        </ReactFlowProvider>
      </div>
    </div>,
    document.body,
  )
}

export function ReviewMode({ app: a }: { app: Controller }) {
  const [hoveredRel, setHoveredRel] = useState<HoveredRelation>()
  const [focusTick, setFocusTick] = useState(0)

  const workbench = useRef<HTMLDivElement>(null)
  useEffect(() => {
    workbench.current?.scrollTo({ top: 0 })
    setHoveredRel(undefined)
  }, [a.reviewCurrentId, a.reviewSession?.status])

  if (!a.reviewSession) return null
  const isCompleted = a.reviewSession.status === 'completed'
  const currentConcept = !isCompleted && a.reviewCurrentId ? a.all.get(a.reviewCurrentId) : undefined

  return (
    <div className="review-shell">
      <ReviewHeader app={a} />
      <div className="review-workbench" ref={workbench}>
        <aside className={'review-left-aux' + (isCompleted ? ' is-summary' : '')} aria-label="复习辅助栏">
          <section className="review-topo-card surface" aria-label="拓扑位置">
            <ReactFlowProvider>
              <ReviewTopoCardInner
                app={a}
                review={{
                  highlightedEdgeId: hoveredRel?.edgeId,
                  highlightedNodeId: hoveredRel?.nodeId,
                  focusTick,
                }}
                onRecenter={() => setFocusTick((v) => v + 1)}
                onExpand={() => a.setReviewTopoOpen(true)}
              />
            </ReactFlowProvider>
          </section>
          {currentConcept && (
            <ReviewRelationsCard
              app={a}
              concept={currentConcept}
              hovered={hoveredRel}
              onHover={setHoveredRel}
            />
          )}
        </aside>

        <section className="review-right" aria-label="沉浸式复习主舞台">
          {isCompleted ? <ReviewSummary app={a} /> : <ReviewStage app={a} />}
        </section>
      </div>

      {currentConcept && <ReviewFooter app={a} concept={currentConcept} />}
      <ReviewTopoModal app={a} />
    </div>
  )
}
