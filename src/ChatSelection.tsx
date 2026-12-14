import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Paperclip, Plus } from 'lucide-react'
import type { Controller } from './controller'

type Picked = { messageId: string; excerpt: string; rect: DOMRect }

// KaTeX renders both MathML and visual glyphs. Keep one editable expression
// when the selection spans a formula, and preserve paragraph/table boundaries.
function excerptOf(range: Range) {
  const fragment = range.cloneContents()
  for (const formula of fragment.querySelectorAll('.katex')) {
    const source = formula.querySelector('annotation')?.textContent
    if (source) formula.replaceWith('$' + source + '$')
  }
  for (const hidden of fragment.querySelectorAll('.katex-mathml, annotation')) hidden.remove()
  for (const block of fragment.querySelectorAll('p,br,li,tr,pre,h1,h2,h3,h4,h5,h6')) block.after('\n')
  for (const cell of fragment.querySelectorAll('th,td')) cell.after('\t')
  return fragment.textContent?.trim() ?? ''
}

function readSelection(timeline: HTMLElement): Picked | undefined {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return
  const range = selection.getRangeAt(0)
  const root = range.commonAncestorContainer
  const element = root instanceof Element ? root : root.parentElement
  const body = element?.closest('.chat-message.assistant .chat-body')
  if (!body || !timeline.contains(body)) return
  const messageId = body.closest<HTMLElement>('[data-message-id]')?.dataset.messageId
  if (!messageId) return
  const excerpt = excerptOf(range)
  if (Array.from(excerpt).length < 6) return
  return { messageId, excerpt, rect: range.getBoundingClientRect() }
}

export function ChatSelection({
  app: a,
  timeline,
}: {
  app: Controller
  timeline: RefObject<HTMLDivElement | null>
}) {
  const [picked, setPicked] = useState<Picked>()
  const [choosing, setChoosing] = useState(false)
  const popover = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let dragging = false
    function update() {
      if (dragging || !timeline.current) return
      setPicked(readSelection(timeline.current))
      setChoosing(false)
    }
    function outside(e: Event) {
      if (!(e.target instanceof Node && popover.current?.contains(e.target))) setPicked(undefined)
    }
    function start(e: PointerEvent) {
      outside(e)
      dragging = !!timeline.current?.contains(e.target as Node)
    }
    function end() {
      if (!dragging) return
      dragging = false
      update()
    }
    function resize() {
      setPicked(undefined)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && popover.current) {
        e.stopPropagation()
        setPicked(undefined)
      }
    }
    document.addEventListener('selectionchange', update)
    document.addEventListener('pointerdown', start, true)
    document.addEventListener('pointerup', end)
    document.addEventListener('pointercancel', end)
    document.addEventListener('keydown', escape, true)
    window.addEventListener('scroll', outside, true)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('selectionchange', update)
      document.removeEventListener('pointerdown', start, true)
      document.removeEventListener('pointerup', end)
      document.removeEventListener('pointercancel', end)
      document.removeEventListener('keydown', escape, true)
      window.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', resize)
    }
  }, [timeline])

  useLayoutEffect(() => {
    if (!picked || !popover.current) return
    const el = popover.current
    const { rect } = picked
    const x = rect.left + (rect.width - el.offsetWidth) / 2
    const above = rect.top - el.offsetHeight - 8
    const y = above > 8 ? above : rect.bottom + 8
    el.style.left = Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8)) + 'px'
    el.style.top = Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8)) + 'px'
  }, [picked, choosing])

  if (!picked) return null
  const { messageId, excerpt } = picked
  function clear() {
    setPicked(undefined)
    window.getSelection()?.removeAllRanges()
  }
  function attach(id: string) {
    clear()
    a.chat.attach(messageId, id, excerpt)
  }
  return createPortal(
    <div className="chat-popover surface" ref={popover} onMouseDown={(e) => e.preventDefault()}>
      <div role="toolbar" aria-label="选中文本操作">
        <button
          onClick={() => {
            clear()
            a.chat.extract({ messageIds: [messageId], excerpt })
          }}
        >
          <Plus size={15} />
          提炼为概念
        </button>
        <button
          disabled={!a.concepts.length}
          aria-expanded={a.current ? undefined : choosing}
          title={a.current ? '补充到「' + a.current.title + '」' : '选择要补充的画布节点'}
          onClick={() => (a.current ? attach(a.current.id) : setChoosing(!choosing))}
        >
          <Paperclip size={15} />
          补充到节点
        </button>
      </div>
      {choosing && (
        <div className="chat-targets" role="group" aria-label="选择补充节点">
          {a.concepts.map((c) => (
            <button key={c.id} onClick={() => attach(c.id)}>
              <i className={'dot ' + c.mastery} />
              <span className="truncate">{c.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  )
}
