import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  Activity,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CloudCheck,
  Ellipsis,
  Layers,
  Lightbulb,
  Link2,
  LoaderCircle,
  MessageCircleQuestion,
  MessagesSquare,
  MousePointer2,
  NotebookPen,
  PanelRightClose,
  PenLine,
  Play,
  Plus,
  Route,
  SendHorizontal,
  Tag,
  Unlink,
  Trash2,
  X,
} from 'lucide-react'
import { levels, pref, savePref, type Controller, type Section } from './controller'
import { ChatPanel } from './ChatPanel'
import type { Concept, Edge, SocraticLog } from './model'
import { samePlanOrder } from './review'
import { IconButton, MasteryMenu, Menu } from './ui'
import { removalLabel } from './removal'
import { TechnicalText } from './TechnicalText'

function Fold({
  name,
  title,
  icon,
  count,
  action,
  children,
  app: a,
  expanded = true,
}: {
  name: Section
  title: string
  icon: ReactNode
  count?: number
  action?: ReactNode
  children: ReactNode
  app: Controller
  expanded?: boolean
}) {
  const [open, set] = useState(expanded || a.section.name === name)
  useEffect(() => {
    if (a.section.name === name) set(true)
  }, [a.section, name])
  return (
    <section className={'fold ' + name} data-section={name}>
      <div className="fold-header">
        <button onClick={() => set(!open)} aria-expanded={open}>
          <span className="fold-icon">{icon}</span>
          {title}
          {count !== undefined && <span className="counter">{count}</span>}
          <ChevronDown size={15} className={open ? '' : '-rotate-90'} />
        </button>
        {action}
      </div>
      {open && <div className="fold-body">{children}</div>}
    </section>
  )
}
function ItemMenu({ edit, remove, disabled }: { edit: () => void; remove: () => void; disabled: boolean }) {
  return (
    <Menu
      label="编辑或删除"
      className="icon mini-icon"
      align="right"
      disabled={disabled}
      trigger={<Ellipsis />}
    >
      <button onClick={edit}>
        <PenLine />
        编辑
      </button>
      <button className="danger" onClick={remove}>
        <Trash2 />
        删除
      </button>
    </Menu>
  )
}
function Question({ app: a, c, q }: { app: Controller; c: Concept; q: SocraticLog }) {
  const [answer, setAnswer] = useState('')
  const update = (patch: Partial<SocraticLog>) =>
    a.updateConcept(c.id, {
      socratic_logs: c.socratic_logs.map((l) => (l.id === q.id ? { ...l, ...patch } : l)),
    })
  const edit = () =>
    a.edit(
      '编辑自测记录',
      [
        { label: '追问', value: q.question, lines: 3 },
        ...(q.answer
          ? [
              { label: '我的回答', value: q.answer, lines: 3 },
              { label: '诊断反馈', value: q.feedback ?? '', lines: 4, optional: true },
            ]
          : []),
      ],
      ([question, answer, feedback]) => update({ question, answer, feedback }),
    )
  function submit() {
    if (answer.trim() && !a.busy) a.evaluate(c, q, answer.trim())
  }
  const suggestion = q.suggested_mastery
  return (
    <div className="question">
      <div className="flex items-start gap-1 justify-between">
        <div className="question-copy" onDoubleClick={edit}>
          <TechnicalText text={q.question} />
        </div>
        <ItemMenu
          edit={edit}
          disabled={!!a.busy}
          remove={() =>
            a.updateConcept(c.id, { socratic_logs: c.socratic_logs.filter((l) => l.id !== q.id) })
          }
        />
      </div>
      {q.answer ? (
        <div onDoubleClick={edit} className="dialogue">
          <div className="my-answer">
            <TechnicalText text={q.answer} />
          </div>
          {q.feedback && <TechnicalText text={q.feedback} />}
          {suggestion && suggestion !== c.mastery && (
            <button className="btn small" onClick={() => a.updateMastery(c, suggestion)}>
              <i className={'dot ' + suggestion} />
              采纳建议，改为{levels[suggestion]}
            </button>
          )}
        </div>
      ) : (
        <div className="answer-box">
          <textarea
            value={answer}
            rows={2}
            placeholder="写下你的思考…"
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit()
            }}
          />
          <div className="flex justify-between items-center">
            <span>Ctrl + Enter 发送</span>
            <IconButton label="提交回答" disabled={!answer.trim() || !!a.busy} onClick={submit}>
              <SendHorizontal size={16} />
            </IconButton>
          </div>
        </div>
      )}
    </div>
  )
}
function RelationNote({ app: a, edge: e }: { app: Controller; edge: Edge }) {
  const edit = () =>
    a.edit(
      '编辑关系',
      [
        { label: '标签', value: e.label },
        { label: '关系说明（支持 Markdown 表格）', value: e.comparison_note ?? '', lines: 7, optional: true },
      ],
      ([label, comparison_note]) =>
        a.commit((w) => ({
          ...w,
          global_edges: w.global_edges.map((l) => (l.id === e.id ? { ...l, label, comparison_note } : l)),
        })),
    )
  const remove = () =>
    a.confirm('删除关系？', '将从知识大脑和全部引用画布移除该关系及其说明。', '删除', () => {
      a.commit((w) => ({
        ...w,
        global_edges: w.global_edges.filter((l) => l.id !== e.id),
        canvases: w.canvases.map((x) => ({ ...x, edge_ids: x.edge_ids.filter((id) => id !== e.id) })),
      }))
    })
  return (
    <details className="relation-note" open={a.relation === e.id}>
      <summary>
        <ChevronRight size={15} />
        <span>
          {a.all.get(e.source)?.title} → {a.all.get(e.target)?.title}
        </span>
      </summary>
      <div className="flex items-center justify-between">
        <b className="violet">{e.label}</b>
        <ItemMenu edit={edit} remove={remove} disabled={!!a.busy} />
      </div>
      <div onDoubleClick={edit} className="markdown">
        {e.comparison_note && <TechnicalText text={e.comparison_note} />}
      </div>
    </details>
  )
}
function Details({ app: a, c }: { app: Controller; c: Concept }) {
  const { analogies, socratic_logs } = c
  const edges = a.edges
    .filter((e) => e.source === c.id || e.target === c.id)
    .sort((x, y) => Number(y.id === a.relation) - Number(x.id === a.relation))
  const draft = a.drafts.includes(c) && !a.brain
  const related = a.ws.canvases.filter((canvas) => canvas.node_refs.some((ref) => ref.concept_id === c.id))
  const source = c.source_chat_ref
  const canJump =
    source &&
    a.ws.canvases.some(
      (canvas) =>
        canvas.canvas_id === source.canvas_id &&
        canvas.chat_messages?.some((m) => m.id === source.message_id),
    )
  const notes = () =>
    a.edit('我的笔记', [{ label: c.title, value: c.notes, lines: 8, optional: true }], ([notes]) =>
      a.updateConcept(c.id, { notes }),
    )
  const links = !!edges.length && (
    <Fold app={a} name="relation" title="概念关系" icon={<Link2 />} count={edges.length} expanded={false}>
      {edges.map((e) => (
        <RelationNote key={e.id} app={a} edge={e} />
      ))}
    </Fold>
  )
  return (
    <>
      <section className="overview" data-section="summary">
        <div className="flex items-center gap-2">
          <h2 className="grow" onDoubleClick={() => a.editConcept(c)}>
            <TechnicalText text={c.title} inline />
          </h2>
          <IconButton label="编辑概念" disabled={!!a.busy} onClick={() => a.editConcept(c)}>
            <PenLine size={17} />
          </IconButton>
        </div>
        <div className="meta">
          <MasteryMenu app={a} c={c} />
          <span>
            <Tag />
            {c.domain_tag}
          </span>
          {draft ? (
            <span>
              <CircleDashed />
              草稿
            </span>
          ) : (
            <span title={'已入脑 · ' + related.map((x) => x.title).join('、')}>
              <CloudCheck />
              关联于 {related.length} 张画布
            </span>
          )}
        </div>
        <div onDoubleClick={() => a.editConcept(c)}>
          <TechnicalText text={c.summary} />
        </div>
        <div className="sheet-actions">
          <button aria-label="生成类比" disabled={!!a.busy} onClick={() => a.action(c.id, 'analogy')}>
            <Lightbulb size={16} />
            类比
          </button>
          <button aria-label="生成追问" disabled={!!a.busy} onClick={() => a.action(c.id, 'ask')}>
            <MessageCircleQuestion size={16} />
            自测
          </button>
          {!a.brain && (
            <button disabled={!!a.busy} onClick={() => a.chat.discuss(c.id)}>
              <MessagesSquare size={16} />
              讨论
            </button>
          )}
          <button
            disabled={!!a.busy || a.ids.length < 2}
            onClick={() => a.setModal({ type: 'link', source: c.id })}
          >
            <Link2 size={16} />
            关联其他概念
          </button>
        </div>
      </section>
      {a.section.name === 'relation' && links}
      <Fold
        app={a}
        name="analogy"
        title="类比理解"
        icon={<Lightbulb />}
        count={analogies.length}
        action={
          <IconButton label="生成类比" disabled={!!a.busy} onClick={() => a.action(c.id, 'analogy')}>
            <Plus size={17} />
          </IconButton>
        }
      >
        {[...analogies].reverse().map((item) => {
          const edit = () =>
            a.edit(
              '编辑类比',
              [
                { label: '类比', value: item.analogy, lines: 4 },
                { label: '类比的局限与反例', value: item.counterexample, lines: 3, optional: true },
              ],
              ([analogy, counterexample]) =>
                a.updateConcept(c.id, {
                  analogies: analogies.map((t) => (t.id === item.id ? { ...t, analogy, counterexample } : t)),
                }),
            )
          return (
            <div className="analogy-paper" onDoubleClick={edit} key={item.id}>
              <ItemMenu
                edit={edit}
                disabled={!!a.busy}
                remove={() => a.updateConcept(c.id, { analogies: analogies.filter((t) => t.id !== item.id) })}
              />
              <TechnicalText text={item.analogy} />
              {item.counterexample && (
                <div className="limit">
                  <b>类比边界</b>
                  <TechnicalText text={item.counterexample} />
                </div>
              )}
            </div>
          )
        })}
        {!analogies.length && (
          <button className="text-link" disabled={!!a.busy} onClick={() => a.action(c.id, 'analogy')}>
            用熟悉的事物理解这个概念
          </button>
        )}
      </Fold>
      <Fold
        app={a}
        name="ask"
        title="苏格拉底自测"
        icon={<MessageCircleQuestion />}
        count={socratic_logs.length}
        action={
          <IconButton label="生成追问" disabled={!!a.busy} onClick={() => a.action(c.id, 'ask')}>
            <Plus size={17} />
          </IconButton>
        }
      >
        {[...socratic_logs].reverse().map((q) => (
          <Question app={a} c={c} q={q} key={q.id} />
        ))}
        {!socratic_logs.length && (
          <button className="text-link" disabled={!!a.busy} onClick={() => a.action(c.id, 'ask')}>
            生成一道边界问题
          </button>
        )}
      </Fold>
      <Fold
        app={a}
        name="notes"
        title="我的笔记"
        icon={<NotebookPen />}
        expanded={!!c.notes}
        action={
          <IconButton label="编辑笔记" onClick={notes}>
            <PenLine size={16} />
          </IconButton>
        }
      >
        {c.notes ? (
          <div onDoubleClick={notes}>
            <TechnicalText text={c.notes} />
          </div>
        ) : (
          <button className="text-link" onClick={notes}>
            写下你的理解
          </button>
        )}
      </Fold>
      {a.section.name !== 'relation' && links}
      <section className="sources">
        <h4>
          <Layers size={16} />
          {source ? '来源' : '来源画布'}
        </h4>
        {source && (
          <button
            className="chat-source"
            disabled={!canJump}
            title={canJump ? source.excerpt : '原对话已不在工作区中'}
            onClick={() => a.chat.viewSource(source)}
          >
            <MessagesSquare size={15} />
            {canJump ? '来自探索对话 · 查看原话' : '来自探索对话 · 原话已移除'}
            {canJump && <ChevronRight size={15} className="ml-auto" />}
          </button>
        )}
        {related.map((x) => (
          <button
            key={x.canvas_id}
            onClick={() => {
              if (!a.busy) {
                a.switchTo(x.canvas_id)
                a.select(c.id, 'summary', false)
              }
            }}
          >
            {x.title}
            <ChevronRight size={15} />
          </button>
        ))}
        {a.brain ? (
          <button className="danger" disabled={!!a.busy} onClick={() => a.remove([c.id])}>
            <Trash2 size={15} />
            从知识大脑彻底删除
          </button>
        ) : (
          <button
            className={draft ? 'danger' : 'detach'}
            disabled={!!a.busy}
            onClick={() => a.remove([c.id])}
          >
            {draft ? <Trash2 size={15} /> : <Unlink size={15} />}
            {removalLabel(draft ? 1 : 0, 1)}
          </button>
        )}
      </section>
    </>
  )
}
function Plan({ app: a }: { app: Controller }) {
  const resumable =
    a.resumableReview && samePlanOrder(a.resumableReview.session, a.plan) ? a.resumableReview : null
  return (
    <section className="plan" data-section="plan">
      <div className="flex items-center gap-2">
        <Route className="accent" size={19} />
        <h3>复习路径</h3>
        <span className="muted">
          {a.done.length} / {a.plan.length}
        </span>
        <IconButton
          className="ml-auto"
          label="收起复习路径"
          onClick={() => {
            a.setPlan([])
            a.setDone([])
            a.show()
          }}
        >
          <X size={16} />
        </IconButton>
      </div>
      <button
        type="button"
        className="btn primary plan-enter-review"
        disabled={!!a.busy || !a.plan.length}
        onClick={() => a.startReview()}
      >
        <Play size={15} fill="currentColor" />
        {resumable ? `继续复习 (${resumable.completed} / ${resumable.total})` : '进入复习模式'}
      </button>
      <progress value={a.done.length} max={a.plan.length} />
      {a.plan.map(({ concept_id: id, reason, priority }, i) => {
        const c = a.all.get(id)
        if (!c) return null
        const done = a.done.includes(id)
        return (
          <div key={id} className={'step' + (done ? ' checked' : '')}>
            <button
              className="check"
              aria-label={'完成 ' + c.title}
              aria-pressed={done}
              disabled={!!a.busy}
              onClick={() => a.togglePlanStep(id)}
            >
              {done ? <Check size={14} /> : i + 1}
            </button>
            <button
              className="step-main"
              onClick={() => {
                a.select(id, 'plan')
                a.center(id)
              }}
            >
              <b>
                <i className={'dot ' + c.mastery} />
                <TechnicalText text={c.title} inline />
              </b>
              <span className="step-reason" title={'优先级 ' + priority}>
                <TechnicalText text={reason} inline />
              </span>
            </button>
            <button type="button" className="step-start" disabled={!!a.busy} onClick={() => a.startReview(i)}>
              从此步开始
            </button>
          </div>
        )
      })}
    </section>
  )
}
function Logs({ app: a }: { app: Controller }) {
  return (
    <div className="logs">
      <div className="flex items-center justify-between">
        <b>本次会话</b>
        <button disabled={!!a.busy} onClick={() => a.setRuns([])}>
          清空日志
        </button>
      </div>
      {!a.runs.length && <p>调用智能体后，这里会显示耗时、输入摘要和结构化结果。</p>}
      {a.runs.map((r) => (
        <details key={r.id} open={!r.trace || a.runs[0] === r}>
          <summary>
            <Activity size={16} />
            <strong>{r.name}</strong>
            <span>{r.time}</span>
          </summary>
          <h4>{r.title}</h4>
          {r.error ? (
            <p className="danger">{r.error}</p>
          ) : r.trace ? (
            <>
              <p>
                {r.trace.agent_name} · {r.trace.latency_ms} ms ·{' '}
                {r.trace.mode === 'local' ? '本地演示' : '模型'}
              </p>
              <b>输入摘要</b>
              <p>{r.trace.input_summary}</p>
              <b>处理摘要</b>
              <p>{r.trace.reasoning_summary}</p>
              <details>
                <summary>结构化输出</summary>
                <pre>{JSON.stringify(r.output, null, 2)}</pre>
              </details>
            </>
          ) : (
            <p>执行中…</p>
          )}
        </details>
      ))}
    </div>
  )
}
function drawerWidth(value: number) {
  return Math.min(640, Math.max(360, Math.round(value)))
}

function Drawer({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(() =>
    drawerWidth(Number(pref('drawerWidth')) || Math.min(412, window.innerWidth * 0.275)),
  )
  const drag = useRef<{ start: number; width: number; current: number } | null>(null)
  function finish(value: number) {
    const next = drawerWidth(value)
    setWidth(next)
    savePref('drawerWidth', String(next))
  }
  return (
    <aside className="inspector" style={{ '--drawer': width + 'px' } as CSSProperties}>
      <div
        className="drawer-grip"
        role="separator"
        aria-label="调整侧栏宽度"
        aria-orientation="vertical"
        aria-valuemin={360}
        aria-valuemax={640}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          drag.current = { start: e.clientX, width, current: width }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId)) {
            const next = drawerWidth(drag.current.width + drag.current.start - e.clientX)
            drag.current.current = next
            setWidth(next)
          }
        }}
        onLostPointerCapture={() => {
          if (!drag.current) return
          const finalWidth = drag.current.current
          drag.current = null
          finish(finalWidth)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') finish(width + 16)
          else if (e.key === 'ArrowRight') finish(width - 16)
          else if (e.key === 'Home') finish(360)
          else if (e.key === 'End') finish(640)
          else return
          e.preventDefault()
        }}
      />
      {children}
    </aside>
  )
}

export function Inspector({ app: a }: { app: Controller }) {
  const body = useRef<HTMLDivElement>(null)
  const canChat = !!a.canvas && !a.brain
  const chat = a.tab === 'chat' && canChat
  const job = chat && a.chat.pending ? undefined : a.busy
  const scroll = () => {
    const el = body.current
    if (!el) return
    const target = el.querySelector<HTMLElement>('[data-section="' + a.section.name + '"]')
    el.scrollTo({
      top: a.section.name === 'summary' ? 0 : Math.max(0, (target?.offsetTop ?? 0) - 6),
      behavior: 'instant',
    })
  }
  useEffect(() => {
    const id = requestAnimationFrame(scroll)
    return () => cancelAnimationFrame(id)
  }, [a.section, a.tab, a.current?.id, a.open])
  if (!a.open) return null
  return (
    <Drawer>
      <div className="tabs">
        <button
          disabled={!canChat}
          title={canChat ? undefined : '打开学习画布后可探索对话'}
          aria-pressed={chat}
          onClick={() => a.setTab('chat')}
        >
          <MessagesSquare />
          探索对话
        </button>
        <button aria-pressed={!chat && a.tab !== 'logs'} onClick={() => a.setTab('details')}>
          <BookOpen />
          节点详情
        </button>
        <button aria-pressed={a.tab === 'logs'} onClick={() => a.setTab('logs')}>
          <Activity />
          Agent 协作日志
        </button>
        <IconButton className="ml-auto" label="收起详情" onClick={() => a.setOpen(false)}>
          <PanelRightClose className="desktop-close" />
          <X className="sheet-close" />
        </IconButton>
      </div>
      {job && (
        <div className="stream">
          <div className="flex items-center gap-2">
            <LoaderCircle size={16} className="animate-spin" />
            {job.name}中…
            <button className="ml-auto" onClick={a.cancel}>
              取消
            </button>
          </div>
          {job.stream && (
            <div
              className="stream-preview"
              ref={(el) => {
                if (el) el.scrollTop = el.scrollHeight
              }}
            >
              <TechnicalText text={job.stream} />
            </div>
          )}
        </div>
      )}
      {chat ? (
        <ChatPanel app={a} key={a.canvas.canvas_id} />
      ) : (
        <div className="inspector-body" ref={body}>
          {a.tab === 'logs' ? (
            <Logs app={a} />
          ) : (
            <>
              {!!a.plan.length && <Plan app={a} />}
              {a.current ? (
                <Details app={a} c={a.current} key={a.current.id} />
              ) : (
                !a.plan.length && (
                  <div className="no-selection">
                    <MousePointer2 size={28} />
                    <h3>{a.selection.length ? '已选 ' + a.selection.length + ' 个概念' : '选择一个概念'}</h3>
                    <p>单击卡片查看详情，或将左侧的智能体拖到卡片上。</p>
                    {a.brain && <p>按住 Shift 拖动框选，创建专题冲刺画布。</p>}
                    {!!a.concepts.length && !a.selection.length && <ConceptList app={a} />}
                  </div>
                )
              )}
            </>
          )}
        </div>
      )}
      <footer>
        <button onClick={() => a.setModal({ type: 'service' })}>
          <CloudCheck size={15} />
          {a.saveStatus}
        </button>
        <span>{a.concepts.length} 个概念</span>
        {!chat && (
          <IconButton label="回到顶部" onClick={() => body.current?.scrollTo({ top: 0 })}>
            <ArrowUp size={15} />
          </IconButton>
        )}
      </footer>
    </Drawer>
  )
}

function ConceptList({ app: a }: { app: Controller }) {
  return (
    <div className="concept-list">
      {a.concepts.map((c) => (
        <button
          key={c.id}
          onClick={() => {
            a.select(c.id)
            a.center(c.id)
          }}
        >
          <i className={'dot ' + c.mastery} />
          <span className="truncate">{c.title}</span>
          <ChevronRight className="ml-auto" size={15} />
        </button>
      ))}
    </div>
  )
}
