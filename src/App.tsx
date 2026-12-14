import { useEffect, useRef } from 'react'
import { CloudUpload, LoaderCircle, Undo2 } from 'lucide-react'
import { useController } from './controller'
import { Header } from './Header'
import { Board } from './Board'
import { Inspector } from './Inspector'
import { Dialogs } from './Dialogs'
import { ReviewMode } from './ReviewMode'

export default function App() {
  const app = useController()
  const latest = useRef(app)
  latest.current = app
  useEffect(() => {
    const editable = (target: EventTarget | null) =>
      target instanceof Element &&
      ((target instanceof HTMLElement && target.isContentEditable) ||
        !!target.closest('input, textarea, select, [role="textbox"], [role="listbox"], [role="menu"], .menu'))
    const interactive = (target: EventTarget | null) =>
      target instanceof Element &&
      !!target.closest('button, a, summary, [role="button"], [role="menuitem"], [role="separator"]')

    function key(e: KeyboardEvent) {
      const a = latest.current
      if (
        !a.ready ||
        a.restoring ||
        a.modal ||
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        editable(e.target)
      )
        return
      // A reader may be selecting text in a rendered answer or note with focus on
      // the document. Leave the browser's selection and editing shortcuts intact.
      if (e.key !== 'Escape' && window.getSelection()?.isCollapsed === false) return
      if (e.repeat && !['=', '+', '-', ' '].includes(e.key)) return
      const mod = e.ctrlKey || e.metaKey
      const lower = e.key.toLowerCase()

      if (a.reviewMode) {
        if (e.key === 'Escape') {
          e.preventDefault()
          if (a.reviewTopoOpen) a.setReviewTopoOpen(false)
          else if (a.reviewChatOpen) a.setReviewChatOpen(false)
          else a.exitReview()
          return
        }
        if (a.reviewTopoOpen || a.reviewChatOpen) return
        if (mod || e.altKey) return
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          a.reviewPrev()
          return
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          a.reviewNext()
          return
        }
        if (e.code === 'Space') {
          if (interactive(e.target)) return
          if (a.reviewMaskMode && a.reviewSession?.status !== 'completed') {
            e.preventDefault()
            if (!e.repeat) a.setReviewRevealed(!a.reviewRevealed)
          }
          return
        }
        const reviewMastery = { '1': 'weak', '2': 'vague', '3': 'mastered' } as const
        if (Object.hasOwn(reviewMastery, e.key) && a.reviewCurrentId) {
          const concept = a.all.get(a.reviewCurrentId)
          if (concept) {
            e.preventDefault()
            a.updateMastery(concept, reviewMastery[e.key as keyof typeof reviewMastery])
          }
        }
        return
      }

      if (a.pending) {
        if (e.key === 'Escape') {
          e.preventDefault()
          a.setPending(undefined)
        }
        return
      }
      if (e.code === 'Space' && !mod && !e.altKey) {
        if (interactive(e.target)) return
        e.preventDefault()
        if (!e.repeat) a.setSpacePan(true)
        return
      }
      if (e.key === 'Escape') {
        a.clear()
        a.fit()
        if (window.innerWidth < 1000) a.setOpen(false)
        return
      }
      if (e.altKey) return
      if (mod) {
        if (lower === 'z' || lower === 'y') {
          e.preventDefault()
          a.travel(e.shiftKey || lower === 'y')
        } else if (lower === 'a' && a.ids.length) {
          e.preventDefault()
          a.setSelected(a.ids)
        } else if (e.key === '0') {
          e.preventDefault()
          a.zoomReset()
        } else if (e.key === '=' || e.key === '+') {
          e.preventDefault()
          a.zoomIn()
        } else if (e.key === '-') {
          e.preventDefault()
          a.zoomOut()
        }
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!a.selection.length || a.busy || interactive(e.target)) return
        e.preventDefault()
        a.remove(a.selection)
        return
      }
      if (e.key === '?') {
        e.preventDefault()
        a.setModal({ type: 'help' })
        return
      }
      if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        a.zoomIn()
        return
      }
      if (e.key === '-') {
        e.preventDefault()
        a.zoomOut()
        return
      }
      if (e.key === '0') {
        e.preventDefault()
        a.setFocus('')
        a.fit()
        return
      }
      if (e.key === ']' || e.key === '\\') {
        e.preventDefault()
        a.setOpen(!a.open)
        return
      }
      if (lower === 'm') {
        a.setMapOpen(!a.mapOpen)
        return
      }
      if (lower === 'v') return a.setTool('pointer')
      if (lower === 'h') return a.setTool('hand')
      if (lower === 's') return a.setTool('select')
      if (lower === 'n' && !a.brain && a.canvas && !a.busy) {
        e.preventDefault()
        a.addNode()
        return
      }
      if (lower === 'i' && !a.busy) {
        e.preventDefault()
        a.setModal({ type: 'import' })
        return
      }
      if (lower === 'c' && !a.brain && a.canvas && !a.busy) {
        e.preventDefault()
        a.chat.discuss(a.current?.id)
        return
      }
      if (!a.current) return
      const masteryByKey = { '1': 'unlearned', '2': 'weak', '3': 'vague', '4': 'mastered' } as const
      if (Object.hasOwn(masteryByKey, e.key)) {
        e.preventDefault()
        a.updateMastery(a.current, masteryByKey[e.key as keyof typeof masteryByKey])
        return
      }
      if (lower === 'e' && !a.busy) {
        e.preventDefault()
        a.editConcept(a.current)
      } else if (lower === 'f') {
        e.preventDefault()
        a.action(a.current.id, 'focus')
      } else if (lower === 'a' && !a.busy) {
        e.preventDefault()
        a.action(a.current.id, 'analogy')
      } else if (lower === 'q' && !a.busy) {
        e.preventDefault()
        a.action(a.current.id, 'ask')
      } else if (lower === 'l' && !a.busy && a.ids.length >= 2) {
        e.preventDefault()
        a.setModal({ type: 'link', source: a.current.id })
      }
    }
    // React Flow selects the keyboard-focused card on Space before a bubbling
    // window listener runs. A temporary pan must leave the selection unchanged.
    function nodeSpace(e: KeyboardEvent) {
      if (e.code !== 'Space' || !(e.target instanceof Element && e.target.matches('.react-flow__node')))
        return
      e.stopPropagation()
      key(e)
    }
    function keyUp(e: KeyboardEvent) {
      if (e.code === 'Space') latest.current.setSpacePan(false)
    }
    function resetPan() {
      latest.current.setSpacePan(false)
    }
    function preventFileNavigation(e: DragEvent) {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    function drop(e: DragEvent) {
      if (!e.dataTransfer?.files.length) return
      e.preventDefault()
      const a = latest.current
      if (!a.ready || a.restoring || a.modal || a.busy || a.reviewMode) return
      if (e.dataTransfer.files.length !== 1) {
        a.notify('请每次拖入一个 TXT 或 Markdown 文件')
        return
      }
      a.setModal({ type: 'import', file: e.dataTransfer.files[0] })
    }
    window.addEventListener('dragover', preventFileNavigation)
    window.addEventListener('drop', drop)
    window.addEventListener('keydown', nodeSpace, true)
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', resetPan)
    return () => {
      window.removeEventListener('keydown', nodeSpace, true)
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', resetPan)
      window.removeEventListener('dragover', preventFileNavigation)
      window.removeEventListener('drop', drop)
    }
  }, [])
  if (!app.ready)
    return (
      <div className="loading-screen">
        <LoaderCircle className="animate-spin" />
        正在打开工作区…
      </div>
    )
  const pendingCount = app.unsynced.reduce((sum, item) => sum + item.count, 0)
  async function reload() {
    app.setRestoring(true)
    try {
      await app.reloadFromServer()
      app.reset()
      app.setRemoved(undefined)
    } finally {
      app.setRestoring(false)
    }
  }
  return (
    <>
      {!app.reviewMode && <Header app={app} />}
      {app.error && (
        <div role="alert" className="save-warning">
          {app.error}
          {app.conflict ? (
            <button
              disabled={!!app.busy}
              onClick={() =>
                app.confirm(
                  '重新载入服务器版本？',
                  '当前窗口尚未同步的内容将被替换。请先通过顶栏数据菜单导出 JSON。',
                  '重新载入',
                  () => void reload(),
                )
              }
            >
              重新载入
            </button>
          ) : (
            <button onClick={() => void app.retrySave()}>重试保存</button>
          )}
        </div>
      )}
      {!app.reviewMode && app.brain && pendingCount > 0 && (
        <div className="draft-banner">
          <CloudUpload size={16} />
          <span>
            当前有 {app.unsynced.length} 张画布的 {pendingCount} 个草稿尚未入脑
          </span>
          <button
            disabled={!!app.busy}
            onClick={() =>
              app.unsynced.length === 1 ? app.weave(app.unsynced[0].canvas) : app.setModal({ type: 'drafts' })
            }
          >
            立即核对沉淀
          </button>
        </div>
      )}
      {app.reviewMode && app.reviewSession ? (
        <ReviewMode app={app} />
      ) : (
        <div className="workspace">
          <Board app={app} />
          <Inspector app={app} />
        </div>
      )}
      <Dialogs app={app} />
      {app.busy && !app.open && !app.modal && !app.reviewMode && (
        <div className="toast flex items-center gap-3">
          <LoaderCircle className="animate-spin" size={16} />
          {app.busy.name}中…<button onClick={app.cancel}>取消</button>
        </div>
      )}
      {app.restoring && (
        <div className="loading-screen">
          <LoaderCircle className="animate-spin" />
          正在更新工作区…
        </div>
      )}
      {app.removed && !app.modal ? (
        <div className="toast undo-toast" role="status">
          已删除 {app.removed.draftCount} 个草稿
          <button disabled={!!app.busy} onClick={app.undoRemoval}>
            <Undo2 size={16} />
            撤销删除
          </button>
        </div>
      ) : (
        app.toast &&
        !app.modal && (
          <div className="toast" role="status">
            {app.toast}
          </div>
        )
      )}
    </>
  )
}
