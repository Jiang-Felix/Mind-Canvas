import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, AtSign, Square, X } from 'lucide-react'
import type { Controller } from './controller'
import type { Concept } from './model'

type Mention = { start: number; end: number; query: string }

function mentionAt(input: HTMLTextAreaElement): Mention | undefined {
  const end = input.selectionStart
  const match = input.value.slice(0, end).match(/[@＠]([^\s@＠]*)$/)
  return match && match.index !== undefined ? { start: match.index, end, query: match[1] } : undefined
}

export function ChatComposer({ app: a }: { app: Controller }) {
  const { setText, references, setReferences, pending, focusKey, send } = a.chat
  const text = pending ? '' : a.chat.text
  const input = useRef<HTMLTextAreaElement>(null)
  const composer = useRef<HTMLDivElement>(null)
  const [picker, setPicker] = useState<Mention>()
  const [index, setIndex] = useState(0)
  const referenced = references
    .map((id) => a.concepts.find((c) => c.id === id))
    .filter((c) => c !== undefined)
  const choices = picker
    ? a.concepts.filter(
        (c) => !references.includes(c.id) && c.title.toLowerCase().includes(picker.query.toLowerCase()),
      )
    : []
  const active = Math.min(index, choices.length - 1)
  const canSend = !!text.trim() && !a.busy && !pending

  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [text])
  useEffect(() => {
    if (focusKey) input.current?.focus()
  }, [focusKey])
  useEffect(() => {
    if (pending) setPicker(undefined)
  }, [pending])
  useEffect(() => {
    if (!picker) return
    function outside(e: Event) {
      if (!composer.current?.contains(e.target as Node)) setPicker(undefined)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [picker])
  useLayoutEffect(() => {
    if (picker)
      composer.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, picker])

  function choose(c: Concept) {
    if (!picker) return
    setReferences([...references, c.id])
    setText(text.slice(0, picker.start) + text.slice(picker.end))
    setPicker(undefined)
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(picker.start, picker.start)
    })
  }
  function submit() {
    if (!canSend) return
    setPicker(undefined)
    send()
  }

  return (
    <div className="chat-composer" ref={composer}>
      {picker && (
        <div className="chat-picker surface" id="chat-picker" role="listbox" aria-label="引用画布概念">
          {choices.length ? (
            choices.map((c, i) => (
              <button
                key={c.id}
                id={'chat-option-' + i}
                role="option"
                aria-selected={active === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(c)}
              >
                <i className={'dot ' + c.mastery} />
                <span className="truncate">{c.title}</span>
              </button>
            ))
          ) : (
            <p>{a.concepts.length ? '没有匹配的可引用概念' : '当前画布还没有概念'}</p>
          )}
        </div>
      )}
      {!pending && !!referenced.length && (
        <div className="chat-references">
          {referenced.map((c) => (
            <button
              key={c.id}
              aria-label={'移除引用 ' + c.title}
              onClick={() => {
                setReferences(references.filter((id) => id !== c.id))
                input.current?.focus()
              }}
            >
              <span className="truncate">@{c.title}</span>
              <X size={13} />
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={input}
        rows={2}
        readOnly={!!pending}
        aria-label="对话输入"
        placeholder={pending ? '正在回答…' : '输入问题，@ 引用画布概念'}
        aria-autocomplete="list"
        aria-controls={picker ? 'chat-picker' : undefined}
        aria-activedescendant={picker && active >= 0 ? 'chat-option-' + active : undefined}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setPicker(mentionAt(e.target))
          setIndex(0)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (picker) {
            if (e.key === 'Escape') {
              setPicker(undefined)
              return
            }
            if (choices.length && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              e.preventDefault()
              setIndex((active + (e.key === 'ArrowUp' ? -1 : 1) + choices.length) % choices.length)
              return
            }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') setPicker(undefined)
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            if (picker && choices[active]) choose(choices[active])
            else submit()
          }
        }}
      />
      <div className="chat-compose-actions">
        <button
          aria-label="引用画布概念"
          disabled={!!pending}
          title="引用画布概念"
          aria-haspopup="listbox"
          aria-expanded={!!picker}
          onClick={() => {
            const cursor = input.current!.selectionStart
            setIndex(0)
            setPicker(picker ? undefined : { start: cursor, end: cursor, query: '' })
            input.current?.focus()
          }}
        >
          <AtSign size={17} />
          引用
        </button>
        {pending ? (
          <button className="chat-stop" onClick={a.cancel}>
            <Square size={12} fill="currentColor" />
            取消生成
          </button>
        ) : (
          <span>Shift + Enter 换行</span>
        )}
        <button
          className="chat-send"
          aria-label="发送消息"
          title="发送消息 (Enter)"
          disabled={!canSend}
          onClick={submit}
        >
          <ArrowUp size={18} />
        </button>
      </div>
    </div>
  )
}
