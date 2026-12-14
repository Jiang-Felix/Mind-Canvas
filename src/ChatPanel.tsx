import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  CheckCheck,
  ListChecks,
  LoaderCircle,
  MessageCircleMore,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react'
import type { Controller } from './controller'
import type { ChatMessage } from './model'
import { TechnicalText } from './TechnicalText'
import { ChatComposer } from './ChatComposer'
import { ChatSelection } from './ChatSelection'
import './chat.css'

const starters = [
  '什么是动态规划？用 01 背包举例。',
  'KV Cache 为什么能加速推理？',
  '图的广度优先搜索和深度优先搜索有什么区别？',
]

function Starters({ app: a }: { app: Controller }) {
  const count = a.chat.references.length
  const questions =
    count > 1
      ? ['这些概念有什么联系和区别？', '举个例子说明它们各自的作用。']
      : count === 1
        ? ['这个概念解决了什么问题？', '举个具体的例子。', '它和画布上的其他概念有什么关系？']
        : starters
  return (
    <div className="chat-starters">
      <MessageCircleMore size={26} />
      <h3>{count ? '围绕引用的概念提问' : '想先弄懂什么？'}</h3>
      <p>从一个问题开始，选中回答里有用的片段，就能把它提炼成画布上的概念。</p>
      {questions.map((question) => (
        <button key={question} disabled={!!a.busy} onClick={() => a.chat.send(question)}>
          {question}
          <ArrowUpRight size={16} />
        </button>
      ))}
    </div>
  )
}

type Turn = Pick<ChatMessage, 'role' | 'content' | 'referenced_node_ids'> &
  Partial<Pick<ChatMessage, 'id' | 'crystallized_refs'>>

function Message({
  app: a,
  message: m,
  nodes,
  index,
  checked,
  toggle,
}: {
  app: Controller
  message: Turn
  nodes: Map<string, string>
  index?: number
  checked?: boolean
  toggle?: () => void
}) {
  const assistant = m.role === 'assistant'
  const id = m.id
  return (
    <article
      className={'chat-message ' + m.role}
      data-message-id={id}
      data-checked={checked}
      aria-label={assistant ? '学习助手' : '我'}
    >
      {toggle && (
        <input
          type="checkbox"
          aria-label={'选择第 ' + index + ' 条消息'}
          checked={checked}
          disabled={!!a.busy}
          onChange={toggle}
        />
      )}
      <div className="chat-turn">
        {assistant && (
          <div className="chat-author">
            {id ? <Sparkles size={16} /> : <LoaderCircle className="animate-spin" size={16} />}
            {id ? '学习助手' : '正在回答…'}
          </div>
        )}
        {!assistant && m.referenced_node_ids.length > 0 && (
          <div className="chat-references">
            {m.referenced_node_ids.map((ref, i) => (
              <span key={i}>@{nodes.get(ref) ?? '已移除概念'}</span>
            ))}
          </div>
        )}
        <div className="chat-body">
          <TechnicalText text={m.content} />
        </div>
        {!!m.crystallized_refs?.length && (
          <div className="chat-linked">
            {m.crystallized_refs.map(({ node_id, node_title }, i) => (
              <button
                key={i}
                disabled={!nodes.has(node_id)}
                title={nodes.has(node_id) ? '定位到「' + nodes.get(node_id) + '」' : '当前画布中已无此概念'}
                onClick={() => a.chat.locate(node_id)}
              >
                <CheckCheck size={13} />
                <span className="truncate">已入画布 · {nodes.get(node_id) ?? node_title}</span>
              </button>
            ))}
          </div>
        )}
        {assistant && id && (
          <div className="chat-actions">
            <button
              className="text-link"
              disabled={!!a.busy || !!toggle}
              onClick={() => a.chat.extract({ messageIds: [id] })}
            >
              <Plus size={14} />
              提炼入画布
            </button>
          </div>
        )}
      </div>
    </article>
  )
}

export function ChatPanel({ app: a }: { app: Controller }) {
  const { pending, jump, extractedKey, focusKey } = a.chat
  const messages = a.canvas?.chat_messages ?? []
  const hasMessages = !!messages.length || !!pending
  const nodes = useMemo(() => new Map(a.concepts.map((c) => [c.id, c.title])), [a.concepts])
  const [batch, setBatch] = useState<string[] | null>(null)
  const selected = messages.filter((m) => batch?.includes(m.id)).map((m) => m.id)
  const timeline = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const anchor = useRef<HTMLElement | null>(null)

  useEffect(() => setBatch(null), [extractedKey, focusKey, jump])

  // Streaming and deferred Markdown rendering can both resize the conversation.
  // Once the reader scrolls up, keep their place until the next question.
  useLayoutEffect(() => {
    const el = timeline.current!
    const resize = new ResizeObserver(() => {
      if (anchor.current) anchor.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
      else if (follow.current && hasMessages) el.scrollTop = el.scrollHeight
    })
    resize.observe(el.firstElementChild!)
    resize.observe(el)
    return () => resize.disconnect()
  }, [hasMessages])
  useLayoutEffect(() => {
    if (!pending) return
    follow.current = true
    const el = timeline.current!
    el.scrollTop = el.scrollHeight
  }, [pending])
  useLayoutEffect(() => {
    if (!jump) return
    const target = timeline.current?.querySelector<HTMLElement>(
      '[data-message-id="' + CSS.escape(jump.messageId) + '"]',
    )
    if (!target) return
    follow.current = false
    anchor.current = target
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    target.classList.add('chat-highlight')
    function end() {
      anchor.current = null
      target?.classList.remove('chat-highlight')
    }
    const timer = window.setTimeout(end, 2200)
    return () => {
      clearTimeout(timer)
      end()
    }
  }, [jump])

  return (
    <section className="chat-panel" aria-label="画布对话">
      <div className="chat-head">
        <span>本画布 · {messages.length} 条消息</span>
        <div className="chat-head-actions">
          <button
            disabled={!messages.length || !!a.busy}
            aria-pressed={!!batch}
            onClick={() => setBatch(batch ? null : [])}
          >
            <ListChecks size={16} />
            批量选入画布
          </button>
          <button
            className="chat-clear"
            aria-label="清空对话"
            title="清空当前画布对话"
            disabled={!messages.length || !!a.busy}
            onClick={() => {
              const canvasId = a.canvas?.canvas_id
              if (!canvasId) return
              a.confirm(
                '清空当前画布对话？',
                `将清除本画布的 ${messages.length} 条探索对话记录。相关的原话链接将一并移除，已提炼的概念和笔记会保留。可用 Ctrl+Z 撤销。`,
                '清空对话',
                () => {
                  setBatch(null)
                  a.commit((w) => ({
                    ...w,
                    global_concepts: w.global_concepts.map((c) =>
                      c.source_chat_ref?.canvas_id === canvasId ? { ...c, source_chat_ref: null } : c,
                    ),
                    canvases: w.canvases.map((c) =>
                      c.canvas_id === canvasId ? { ...c, chat_messages: [] } : c,
                    ),
                  }))
                  a.notify('已清空当前画布对话（可按 Ctrl+Z 撤销）')
                },
              )
            }}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>
      <div
        className="chat-timeline"
        ref={timeline}
        onWheel={() => {
          anchor.current = null
        }}
        onPointerDown={() => {
          anchor.current = null
        }}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36
        }}
      >
        <div className="chat-thread" role="log" aria-label="对话记录" aria-busy={!!pending}>
          {!hasMessages && <Starters app={a} />}
          {messages.map((m, i) => (
            <Message
              app={a}
              key={m.id}
              message={m}
              nodes={nodes}
              index={i + 1}
              checked={batch?.includes(m.id)}
              toggle={
                batch
                  ? () =>
                      setBatch(batch.includes(m.id) ? batch.filter((id) => id !== m.id) : [...batch, m.id])
                  : undefined
              }
            />
          ))}
          {pending && (
            <>
              <Message app={a} message={{ ...pending, role: 'user' }} nodes={nodes} />
              <Message
                app={a}
                message={{ role: 'assistant', content: a.busy?.stream ?? '', referenced_node_ids: [] }}
                nodes={nodes}
              />
            </>
          )}
        </div>
      </div>
      {!batch && !a.busy && <ChatSelection app={a} timeline={timeline} />}
      {batch ? (
        <div className="chat-batch">
          <span>已选 {selected.length} 条</span>
          <button
            className="btn primary"
            disabled={!selected.length || !!a.busy}
            onClick={() => a.chat.extract({ messageIds: selected, batch: true })}
          >
            合并提炼入画布
          </button>
          <button className="btn" disabled={!!a.busy} onClick={() => setBatch(null)}>
            取消
          </button>
        </div>
      ) : (
        <ChatComposer app={a} />
      )}
    </section>
  )
}
