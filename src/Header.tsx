import { useRef, useState } from 'react'
import {
  Brain,
  BrainCircuit,
  Check,
  ChevronDown,
  CircleHelp,
  Database,
  Ellipsis,
  FileJson,
  FileText,
  Files,
  FolderOpen,
  Grid2X2,
  Moon,
  PenLine,
  Plus,
  ScrollText,
  Sun,
  Trash2,
} from 'lucide-react'
import { parseWorkspace, toMarkdown } from './model'
import { Menu } from './ui'
import { ConceptSearch } from './Search'
import { readLegacyWorkspace, identical } from './persistence'
import type { Controller, Theme } from './controller'

function download(name: string, data: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: 'text/plain;charset=utf-8' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}

export function Header({ app: a }: { app: Controller }) {
  const file = useRef<HTMLInputElement>(null)
  const [legacy] = useState(readLegacyWorkspace)
  const { ws, brain, canvas, busy } = a
  const backup = () => download('MindCanvas.json', JSON.stringify(ws, null, 2))
  const markdown = () =>
    download(
      (brain ? '知识大脑' : (canvas?.title ?? '思绪沙盘')) + '.md',
      toMarkdown(ws, brain ? undefined : canvas?.canvas_id),
    )
  async function restore(f: File) {
    try {
      const next = parseWorkspace(await f.text())
      a.setModal({ type: 'workspace', incoming: next })
    } catch (e) {
      a.notify(e instanceof Error ? e.message : '无法读取备份')
    }
  }
  return (
    <header className="topbar">
      <div className="flex items-center min-w-0">
        <div className="brand">
          <img src="/mark.svg" alt="" />
          <b>思绪沙盘</b>
        </div>
        <span className="divider" />
        <Menu
          label="切换画布"
          className="canvas-switch"
          disabled={!!busy}
          trigger={
            <>
              <span className="truncate">{canvas?.title ?? '我的画布'}</span>
              <ChevronDown size={15} />
            </>
          }
        >
          <div className="menu-title">学习画布</div>
          {ws.canvases.map((c) => (
            <button key={c.canvas_id} onClick={() => a.switchTo(c.canvas_id)}>
              <Files size={16} />
              <span className="truncate max-w-52">{c.title}</span>
              {canvas === c && !brain && <Check className="ml-auto accent" />}
            </button>
          ))}
          <hr />
          <button onClick={a.createBlank}>
            <Plus />
            新建空白画布
          </button>
          {canvas && !brain && (
            <>
              <button
                onClick={() =>
                  a.edit('重命名画布', [{ label: '画布名称', value: canvas.title }], ([title]) =>
                    a.commit((w) => ({
                      ...w,
                      canvases: w.canvases.map((c) => (c === canvas ? { ...c, title } : c)),
                    })),
                  )
                }
              >
                <PenLine />
                重命名当前画布
              </button>
              <button className="danger" onClick={a.deleteCanvas}>
                <Trash2 />
                删除当前画布
              </button>
            </>
          )}
        </Menu>
      </div>
      <ConceptSearch app={a} />
      <nav className="switcher" aria-label="切换视图">
        <button
          aria-pressed={!brain}
          onClick={() => (canvas ? a.switchTo(canvas.canvas_id) : a.createBlank())}
        >
          <Grid2X2 />
          当前画布
        </button>
        <button aria-pressed={brain} onClick={() => a.switchTo()}>
          <Brain />
          知识大脑
        </button>
      </nav>
      <button
        className="service-pill"
        aria-label="服务状态"
        title={a.serviceLabel}
        onClick={() => a.setModal({ type: 'service' })}
      >
        <i
          className={
            'dot ' +
            (!a.health || a.health.status !== 'ok' || a.probe === 'failed'
              ? 'weak'
              : a.probe === 'connected'
                ? 'mastered'
                : a.health.mode === 'model'
                  ? 'vague'
                  : 'unlearned')
          }
        />
        {a.serviceLabel === '已配置（模型模式）' ? (
          <>
            <span className="long-mode">已配置（模型模式）</span>
            <span className="short-mode">模型已配置</span>
          </>
        ) : (
          a.serviceLabel
        )}
      </button>
      <div className="header-actions">
        <button
          className="btn"
          disabled={!!busy}
          onClick={() => a.setModal({ type: 'import' })}
          title="导入新资料"
          aria-label="导入资料"
        >
          <Plus size={18} />
          <span>导入资料</span>
        </button>
        {brain ? (
          <button
            className="btn primary"
            disabled={!!busy || !a.ids.length}
            onClick={a.derive}
            title="创建专题冲刺画布"
          >
            <Files />
            <span>专题冲刺{a.selection.length ? ' (' + a.selection.length + ')' : ''}</span>
          </button>
        ) : canvas?.node_refs.length ? (
          <button
            className={'btn consolidate ' + (a.drafts.length ? 'primary' : 'synced')}
            aria-label={a.drafts.length ? '沉淀入大脑' : '已同步至大脑'}
            disabled={!!busy || !canvas || !a.drafts.length}
            onClick={() => a.weave()}
            title={a.drafts.length ? `核对并沉淀 ${a.drafts.length} 个草稿` : '当前画布没有待沉淀的草稿'}
          >
            {a.drafts.length ? <BrainCircuit /> : <Check />}
            <span>{a.drafts.length ? '沉淀入大脑' : '已同步至大脑'}</span>
            {a.drafts.length > 0 && <b className="sync-count">{a.drafts.length}</b>}
          </button>
        ) : null}
        <span className="divider" />
        <Menu
          label="工作区数据"
          align="right"
          className="icon data-menu"
          trigger={
            <>
              <Database />
              <span>数据</span>
              <ChevronDown size={13} />
            </>
          }
        >
          <div className="menu-title">工作区数据</div>
          <button disabled={!!busy} onClick={() => file.current?.click()}>
            <FolderOpen />
            导入工作区 JSON
          </button>
          <button onClick={backup}>
            <FileJson />
            导出工作区 JSON
          </button>
          {legacy && !identical(legacy, ws) && (
            <button disabled={!!busy} onClick={() => a.setModal({ type: 'workspace', incoming: legacy })}>
              <Files />
              恢复旧版浏览器数据
            </button>
          )}
          <button onClick={markdown}>
            <FileText />
            导出 Markdown
          </button>
        </Menu>
        <Menu label="更多选项" align="right" className="icon" trigger={<Ellipsis size={21} />}>
          <div className="menu-title">界面风格</div>
          {(
            [
              ['light', '极简工坊', Sun],
              ['paper', '温润纸墨', ScrollText],
              ['dark', '黑曜石', Moon],
            ] as const
          ).map(([value, name, Icon]) => (
            <button key={value} onClick={() => a.setTheme(value as Theme)}>
              <Icon />
              {name}
              {a.theme === value && <Check className="ml-auto accent" />}
            </button>
          ))}
          <hr />
          <button onClick={() => a.setModal({ type: 'help' })}>
            <CircleHelp />
            使用帮助
          </button>
        </Menu>
        <input
          hidden
          type="file"
          ref={file}
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void restore(f)
            e.target.value = ''
          }}
        />
      </div>
    </header>
  )
}
