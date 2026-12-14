import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import type { Concept, Mastery } from './model'
import { levels, type Controller } from './controller'

type MenuProps = {
  label: string
  trigger: ReactNode
  children: ReactNode
  className?: string
  align?: 'left' | 'right'
  disabled?: boolean
}
export function Menu({ label, trigger, children, className = '', align = 'left', disabled }: MenuProps) {
  const [open, set] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open) return
    const el = panel.current!
    const b = button.current!.getBoundingClientRect()
    const x = align === 'left' ? b.left : b.right - el.offsetWidth
    el.style.left = Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, x)) + 'px'
    el.style.top =
      (b.bottom + el.offsetHeight + 12 > window.innerHeight
        ? Math.max(8, b.top - el.offsetHeight - 6)
        : b.bottom + 6) + 'px'
    function outside(e: Event) {
      if (!el.contains(e.target as Node) && !button.current?.contains(e.target as Node)) set(false)
    }
    function keys(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        set(false)
        button.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', outside)
    document.addEventListener('keydown', keys, true)
    el.querySelector('button')?.focus()
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', outside)
      document.removeEventListener('keydown', keys, true)
    }
  }, [open, align])
  return (
    <>
      <button
        ref={button}
        className={className + ' nodrag nopan'}
        disabled={disabled}
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={(e) => {
          e.stopPropagation()
          set(!open)
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            className="menu surface"
            ref={panel}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              set(false)
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  )
}
export function MasteryMenu({ app, c, compact = false }: { app: Controller; c: Concept; compact?: boolean }) {
  return (
    <Menu
      label={'掌握度 · ' + levels[c.mastery]}
      className={'mastery ' + c.mastery + (compact ? ' compact' : '')}
      align="right"
      trigger={
        <>
          <i className={'dot ' + c.mastery} />
          {!compact && (
            <>
              {levels[c.mastery]} <ChevronDown size={13} />
            </>
          )}
        </>
      }
    >
      {(Object.keys(levels) as Mastery[]).map((m) => (
        <button key={m} onClick={() => app.updateMastery(c, m)}>
          <i className={'dot ' + m} />
          {levels[m]}
          {m === c.mastery && <Check size={15} className="ml-auto" />}
        </button>
      ))}
    </Menu>
  )
}
export const IconButton = ({
  label,
  title,
  children,
  onClick,
  disabled,
  className = '',
}: {
  label: string
  title?: string
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  className?: string
}) => (
  <button
    type="button"
    title={title ?? label}
    aria-label={label}
    onClick={onClick}
    disabled={disabled}
    className={'icon ' + className}
  >
    {children}
  </button>
)
