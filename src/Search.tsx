import { useEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import type { Controller } from './controller'

export function ConceptSearch({ app: a }: { app: Controller }) {
  const input = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const keyword = query.trim().toLowerCase()
  const matches = a.concepts.filter((c) =>
    [c.title, c.summary, c.domain_tag].some((s) => s.toLowerCase().includes(keyword)),
  )
  const index = Math.min(active, Math.max(0, matches.length - 1))
  function close() {
    setExpanded(false)
    setQuery('')
    setActive(0)
    input.current?.blur()
  }
  function locate(id: string) {
    close()
    a.setFocus('')
    a.setTool('pointer')
    const desktop = window.innerWidth >= 1000
    if (!desktop) a.setOpen(false)
    a.select(id, 'summary', desktop && a.open)
    a.center(id, 1.12)
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!a.modal && (e.metaKey || e.ctrlKey) && ['k', 'f'].includes(e.key.toLowerCase())) {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
        setExpanded(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [a.modal])
  useEffect(() => {
    box.current?.querySelector('.search-results [aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index, expanded])
  return (
    <div
      className="concept-search"
      ref={box}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setExpanded(false)
      }}
    >
      <Search size={16} />
      <input
        ref={input}
        type="search"
        placeholder="搜索概念"
        aria-label="搜索概念"
        role="combobox"
        aria-expanded={expanded}
        aria-controls="search-options"
        aria-activedescendant={expanded && matches[index] ? 'result-' + matches[index].id : undefined}
        autoComplete="off"
        value={query}
        onFocus={() => setExpanded(true)}
        onClick={() => setExpanded(true)}
        onChange={(e) => {
          setExpanded(true)
          setQuery(e.target.value)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.stopPropagation()
            close()
          }
          if (e.key === 'Enter' && matches[index]) locate(matches[index].id)
          if (['ArrowDown', 'ArrowUp'].includes(e.key) && matches.length) {
            e.preventDefault()
            setActive((index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
          }
        }}
      />
      {expanded || query ? (
        <button aria-label="关闭搜索" onClick={close}>
          <X size={15} />
        </button>
      ) : (
        <kbd>Ctrl K</kbd>
      )}
      {expanded && (
        <div id="search-options" className="search-results surface" role="listbox">
          <div className="menu-title">
            {a.brain ? (a.filter === 'all' ? '知识大脑' : '筛选结果') : '当前画布'} · {matches.length} 个概念
          </div>
          {matches.map((c, i) => (
            <button
              key={c.id}
              id={'result-' + c.id}
              role="option"
              aria-selected={i === index}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => locate(c.id)}
            >
              <i className={'dot ' + c.mastery} />
              <span className="truncate">{c.title}</span>
              <small className="truncate">{c.domain_tag}</small>
            </button>
          ))}
          {!matches.length && <p>没有找到匹配的概念</p>}
        </div>
      )}
    </div>
  )
}
