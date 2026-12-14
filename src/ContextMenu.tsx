import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  Focus,
  LayoutDashboard,
  Link2,
  Maximize,
  MessagesSquare,
  PenLine,
  Plus,
  Redo2,
  Route,
  ScanSearch,
  SquarePlus,
  Tag,
  Trash2,
  Undo2,
  Unlink,
  WandSparkles,
  Files,
} from 'lucide-react'
import { levels, type Controller } from './controller'
import type { Concept, Edge, Mastery } from './model'
import { removalLabel } from './removal'

export type CanvasMenu =
  | { kind: 'pane'; x: number; y: number }
  | { kind: 'node'; x: number; y: number; id: string }
  | { kind: 'edge'; x: number; y: number; edge: Edge }

function MasteryStrip({
  app: a,
  concept: c,
  close,
}: {
  app: Controller
  concept: Concept
  close: () => void
}) {
  return (
    <div className="ctx-mastery" role="group" aria-label="快速设置掌握度">
      {(Object.keys(levels) as Mastery[]).map((m, i) => (
        <button
          key={m}
          type="button"
          className={c.mastery === m ? 'active' : ''}
          title={`${levels[m]} (${i + 1})`}
          aria-pressed={c.mastery === m}
          onClick={() => {
            a.updateMastery(c, m)
            close()
          }}
        >
          <i className={'dot ' + m} />
          <span>{levels[m]}</span>
          {c.mastery === m && <Check size={12} />}
        </button>
      ))}
    </div>
  )
}

export function ContextMenu({
  app: a,
  menu,
  close,
}: {
  app: Controller
  menu: CanvasMenu | undefined
  close: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!menu || !panel.current) return
    const el = panel.current
    const left = Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, menu.x))
    const top = Math.max(8, Math.min(window.innerHeight - el.offsetHeight - 8, menu.y))
    el.style.left = left + 'px'
    el.style.top = top + 'px'
    // Keep shortcuts and arrow keys off the previously focused canvas node.
    el.focus({ preventScroll: true })

    function outside(e: Event) {
      if (!(e.target instanceof Node && el.contains(e.target))) close()
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', close)
    window.addEventListener('wheel', outside, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('wheel', outside)
    }
  }, [menu, close])

  if (!menu) return null

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
    if (!items.length) return
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    const last = items.length - 1
    if (e.key === 'Home') items[0].focus()
    else if (e.key === 'End') items[last].focus()
    else if (e.key === 'ArrowUp') items[idx <= 0 ? last : idx - 1].focus()
    else items[(idx + 1) % items.length].focus()
  }

  const run = (fn: () => void) => () => {
    close()
    fn()
  }

  let body = null
  if (menu.kind === 'node') {
    const c = a.all.get(menu.id)
    if (!c) return null
    const multi = a.selection.length > 1 && a.selection.includes(menu.id)
    const draft = a.drafts.includes(c) && !a.brain
    const multiDrafts = a.drafts.filter((item) => a.selection.includes(item.id)).length
    const focused = a.focus === c.id
    body = multi ? (
      <>
        <div className="menu-title">已选 {a.selection.length} 个概念</div>
        {a.brain && (
          <button disabled={!!a.busy} onClick={run(a.derive)}>
            <Files />
            <span>创建冲刺画布</span>
          </button>
        )}
        <button disabled={!!a.busy} onClick={run(() => a.reclassify(a.selection))}>
          <Tag />
          <span>批量修改领域</span>
        </button>
        {a.brain ? (
          <button className="danger" disabled={!!a.busy} onClick={run(() => a.remove(a.selection))}>
            <Trash2 />
            <span>从知识大脑彻底删除</span>
            <kbd>Del</kbd>
          </button>
        ) : (
          <button
            className={multiDrafts ? 'danger' : ''}
            disabled={!!a.busy}
            onClick={run(() => a.remove(a.selection))}
          >
            {multiDrafts ? <Trash2 /> : <Unlink />}
            <span>{removalLabel(multiDrafts, a.selection.length)}</span>
            <kbd>Del</kbd>
          </button>
        )}
        <hr />
        <button onClick={run(a.clear)}>
          <span>取消选择</span>
          <kbd>Esc</kbd>
        </button>
      </>
    ) : (
      <>
        <div className="menu-title truncate">{c.title}</div>
        <MasteryStrip app={a} concept={c} close={close} />
        <hr />
        <button disabled={!!a.busy} onClick={run(() => a.editConcept(c))}>
          <PenLine />
          <span>编辑概念</span>
          <kbd>E</kbd>
        </button>
        <button disabled={!!a.busy} onClick={run(() => a.action(c.id, 'analogy'))}>
          <WandSparkles className="blue" />
          <span>类比理解</span>
          <kbd>A</kbd>
        </button>
        <button disabled={!!a.busy} onClick={run(() => a.action(c.id, 'ask'))}>
          <ScanSearch className="violet" />
          <span>苏格拉底追问</span>
          <kbd>Q</kbd>
        </button>
        {!a.brain && (
          <button disabled={!!a.busy} onClick={run(() => a.chat.discuss(c.id))}>
            <MessagesSquare className="blue" />
            <span>在对话中讨论</span>
            <kbd>C</kbd>
          </button>
        )}
        <button
          disabled={!!a.busy || a.ids.length < 2}
          onClick={run(() => a.setModal({ type: 'link', source: c.id }))}
        >
          <Link2 />
          <span>关联其他概念</span>
          <kbd>L</kbd>
        </button>
        <button onClick={run(() => a.action(c.id, 'focus'))}>
          <Focus />
          <span>{focused ? '退出聚焦' : '聚焦该概念'}</span>
          <kbd>F</kbd>
        </button>
        <hr />
        {a.brain ? (
          <button className="danger" disabled={!!a.busy} onClick={run(() => a.remove([c.id]))}>
            <Trash2 />
            <span>从知识大脑彻底删除</span>
            <kbd>Del</kbd>
          </button>
        ) : (
          <button className={draft ? 'danger' : ''} disabled={!!a.busy} onClick={run(() => a.remove([c.id]))}>
            {draft ? <Trash2 /> : <Unlink />}
            <span>{removalLabel(draft ? 1 : 0, 1)}</span>
            <kbd>Del</kbd>
          </button>
        )}
      </>
    )
  } else if (menu.kind === 'edge') {
    const e = menu.edge
    const title = `${a.all.get(e.source)?.title ?? ''} → ${a.all.get(e.target)?.title ?? ''}`
    body = (
      <>
        <div className="menu-title truncate">{title}</div>
        <button onClick={run(() => a.inspect(e))}>
          <Link2 />
          <span>查看关系详情</span>
        </button>
        <button
          disabled={!!a.busy}
          onClick={run(() =>
            a.edit(
              '编辑关系',
              [
                { label: '标签', value: e.label },
                {
                  label: '关系说明（支持 Markdown 表格）',
                  value: e.comparison_note ?? '',
                  lines: 7,
                  optional: true,
                },
              ],
              ([label, comparison_note]) =>
                a.commit((w) => ({
                  ...w,
                  global_edges: w.global_edges.map((l) =>
                    l.id === e.id ? { ...l, label, comparison_note } : l,
                  ),
                })),
            ),
          )}
        >
          <PenLine />
          <span>编辑关系</span>
        </button>
        <hr />
        <button
          className="danger"
          disabled={!!a.busy}
          onClick={run(() =>
            a.confirm('删除关系？', '将从知识大脑和全部引用画布移除该关系及其说明。', '删除', () => {
              a.commit((w) => ({
                ...w,
                global_edges: w.global_edges.filter((l) => l.id !== e.id),
                canvases: w.canvases.map((x) => ({ ...x, edge_ids: x.edge_ids.filter((id) => id !== e.id) })),
              }))
            }),
          )}
        >
          <Trash2 />
          <span>删除关系</span>
        </button>
      </>
    )
  } else {
    body = (
      <>
        <div className="menu-title truncate">{a.brain ? '知识大脑' : (a.canvas?.title ?? '画布操作')}</div>
        {!a.brain && a.canvas && (
          <>
            <button disabled={!!a.busy} onClick={run(a.addNode)}>
              <SquarePlus />
              <span>手动新建概念</span>
              <kbd>N</kbd>
            </button>
            <button disabled={!!a.busy} onClick={run(() => a.chat.discuss())}>
              <MessagesSquare className="blue" />
              <span>打开探索对话</span>
              <kbd>C</kbd>
            </button>
          </>
        )}
        <button disabled={!!a.busy} onClick={run(() => a.setModal({ type: 'import' }))}>
          <Plus />
          <span>导入资料</span>
          <kbd>I</kbd>
        </button>
        <hr />
        <button disabled={!a.ids.length} onClick={run(a.arrange)}>
          <LayoutDashboard />
          <span>自动排版</span>
        </button>
        <button
          onClick={run(() => {
            a.setFocus('')
            a.fit()
          })}
        >
          <Maximize />
          <span>适应画布</span>
          <kbd>0</kbd>
        </button>
        <button disabled={!!a.busy || !a.ids.length} onClick={run(a.review)}>
          <Route />
          <span>规划复习路径</span>
        </button>
        <hr />
        <button disabled={!a.ids.length} onClick={run(() => a.setSelected(a.ids))}>
          <span>全选概念</span>
          <kbd>Ctrl A</kbd>
        </button>
        <button disabled={!a.canUndo || !!a.busy} onClick={run(() => a.travel())}>
          <Undo2 />
          <span>撤销</span>
          <kbd>Ctrl Z</kbd>
        </button>
        <button disabled={!a.canRedo || !!a.busy} onClick={run(() => a.travel(true))}>
          <Redo2 />
          <span>重做</span>
          <kbd>Ctrl Y</kbd>
        </button>
      </>
    )
  }

  return createPortal(
    <div
      ref={panel}
      className="menu context-menu surface"
      role="menu"
      aria-label="上下文菜单"
      tabIndex={-1}
      onKeyDown={onKey}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) close()
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {body}
    </div>,
    document.body,
  )
}
