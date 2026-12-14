import { useEffect, useRef, useState } from 'react'
import { BrainCircuit, FileUp, LayersPlus, LoaderCircle, Plus, Sparkles, X } from 'lucide-react'
import { IconButton } from './ui'
import type { Controller } from './controller'
import { mergeWorkspaces, type Proposals, type Workspace } from './model'
import './import-dialog.css'

function Import({ app: a, initial }: { app: Controller; initial?: File }) {
  const target = a.brain ? undefined : a.canvas
  const [choice, setChoice] = useState<'append' | 'create'>(target?.node_refs.length ? 'append' : 'create')
  const mode = target ? choice : 'create'
  const [text, set] = useState('')
  const [title, setTitle] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [reading, setReading] = useState(false)
  const pending = reading || !!a.busy
  async function read(f: File) {
    if (!/\.(txt|md|markdown)$/i.test(f.name)) {
      a.notify('请选择 TXT 或 Markdown 文本文件')
      return
    }
    if (f.size > 400004) {
      a.notify('文件过大，请拆分为 10 万字以内的资料')
      return
    }
    setReading(true)
    try {
      const data = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer())
      if (!data.trim()) {
        a.notify('文件中没有可读的文字')
        return
      }
      if (data.length > 100000) {
        a.notify('资料超过 10 万字，请分段导入')
        return
      }
      set(data)
      setTitle((old) => old || f.name.replace(/\.[^.]+$/, ''))
    } catch {
      a.notify('读取失败，请选择 UTF-8 编码的文本文件')
    } finally {
      setReading(false)
    }
  }
  useEffect(() => {
    if (initial) void read(initial)
  }, [initial])
  return (
    <form
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          if (!pending) setDragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        setDragging(false)
        if (pending) return
        if (e.dataTransfer.files.length !== 1) {
          a.notify('请每次拖入一个文件')
          return
        }
        void read(e.dataTransfer.files[0])
      }}
      className={dragging ? 'import-form drag-target' : 'import-form'}
      onSubmit={(e) => {
        e.preventDefault()
        if (!pending && text.trim()) a.decompose(text.trim(), mode === 'create' ? title.trim() : '', mode)
      }}
    >
      <div className="import-mode" role="group" aria-label="导入方式">
        <button
          type="button"
          aria-pressed={mode === 'append'}
          disabled={!target || !!a.busy}
          title={!target ? '请先打开一张学习画布' : undefined}
          onClick={() => setChoice('append')}
        >
          <LayersPlus size={16} />
          追加到当前画布
        </button>
        <button
          type="button"
          aria-pressed={mode === 'create'}
          disabled={!!a.busy}
          onClick={() => setChoice('create')}
        >
          <Plus size={16} />
          新建画布
        </button>
      </div>
      {mode === 'append' && target ? (
        <p className="import-target" role="status">
          「<strong title={target.title}>{target.title}</strong>」已有 {target.node_refs.length}{' '}
          个概念。自动去重，只添加关键关联。
        </p>
      ) : (
        <label>
          画布名称
          <input
            value={title}
            disabled={pending}
            placeholder="留空时自动命名"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
      )}
      <p>粘贴教材或课堂笔记，也可以拖入 TXT 或 Markdown 文件。</p>
      {a.health?.mode === 'local' ? (
        <p className="notice">
          {mode === 'append'
            ? '演示模式根据关键词匹配已有概念，模拟追加新概念。'
            : '演示模式按段落拆解资料，最多提取 10 个概念。'}
        </p>
      ) : a.health?.status === 'ok' ? (
        <p className="model-disclosure">
          {mode === 'append'
            ? '模型将收到新资料，以及当前画布的概念摘要和关系。'
            : '资料将发送至已配置的模型服务，提炼核心概念与关系。'}
        </p>
      ) : (
        <p className="notice">请先检查后端服务和模型配置。</p>
      )}
      <label>
        学习资料
        <textarea
          placeholder="粘贴资料或拖入文件…"
          disabled={pending}
          autoFocus
          required
          maxLength={100000}
          rows={9}
          value={text}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap justify-between gap-2 items-center">
        <button type="button" className="text-link" disabled={pending} onClick={() => file.current?.click()}>
          <FileUp size={15} />
          读取 TXT / MD
        </button>
        <button
          type="button"
          className="text-link"
          disabled={pending}
          onClick={() =>
            set(
              '自回归生成是根据已生成的上下文预测下一个 Token。\nKV Cache 机制通过缓存历史 Token 的 Key 和 Value，避免重复计算。\n分组查询注意力 GQA 将多个查询头分组，共享键和值，降低缓存占用。',
            )
          }
        >
          填入示例
        </button>
        <small className="muted">{text.length} / 100000</small>
      </div>
      <input
        ref={file}
        hidden
        type="file"
        accept=".txt,.md,.markdown"
        onChange={async (e) => {
          const f = e.target.files?.[0]
          if (!f) return
          e.target.value = ''
          await read(f)
        }}
      />
      <div className="form-foot">
        <small>
          {a.health?.mode === 'local' ? '本地演示 · 规则拆解' : (a.health?.model ?? '请检查后端连接')}
        </small>
        <button type="button" className="btn" onClick={() => (a.busy ? a.cancel() : a.setModal(undefined))}>
          取消
        </button>
        <button className="btn primary" disabled={pending || !text.trim()}>
          {a.busy ? (
            <>
              <LoaderCircle className="animate-spin" />
              正在拆解…
            </>
          ) : (
            <>
              <Sparkles />
              {mode === 'append' ? '拆解并追加' : '拆解并建图'}
            </>
          )}
        </button>
      </div>
      {mode === 'create' && (
        <button
          type="button"
          className="text-link import-blank"
          disabled={pending}
          onClick={() => a.createBlankFromImport(title.trim())}
        >
          或者：创建空白画布，从对话开始探索 →
        </button>
      )}
    </form>
  )
}

function Restore({ app: a, incoming }: { app: Controller; incoming: Workspace }) {
  const [error, setError] = useState('')
  async function apply(merge: boolean) {
    setError('')
    a.setRestoring(true)
    try {
      const next = merge ? mergeWorkspaces(a.ws, incoming) : incoming
      const { backup_path } = await a.restoreBackup(next)
      a.setRemoved(undefined)
      a.setModal(undefined)
      a.switchTo(merge ? (a.canvas?.canvas_id ?? next.canvases[0]?.canvas_id) : next.canvases[0]?.canvas_id)
      a.setRuns([])
      a.notify(
        '已' +
          (merge ? '合并' : '覆盖') +
          '工作区，原数据已备份至 data/backups/' +
          backup_path.split(/[\\/]/).at(-1),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败，原数据未更改。')
    } finally {
      a.setRestoring(false)
    }
  }
  return (
    <>
      <p>
        所选文件包含 {incoming.canvases.length} 张画布和 {incoming.global_concepts.length}{' '}
        个概念。导入前会将原工作区自动备份至 data/backups/。
      </p>
      <p className="notice info">
        合并会保留两边的数据，跳过相同记录，对有冲突的内容保留两个版本。覆盖会替换现有的全部画布和知识大脑。
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-foot">
        <button className="btn" disabled={a.restoring} onClick={() => a.setModal(undefined)}>
          取消
        </button>
        <button className="btn danger" disabled={a.restoring} onClick={() => void apply(false)}>
          覆盖工作区
        </button>
        <button className="btn primary" disabled={a.restoring} onClick={() => void apply(true)}>
          {a.restoring ? '正在备份并导入…' : '合并工作区'}
        </button>
      </div>
    </>
  )
}

function LinkConcept({ app: a, source }: { app: Controller; source: string }) {
  const options = a.concepts.filter((c) => c.id !== source)
  const [target, setTarget] = useState(options[0]?.id ?? '')
  function connect(intent: 'compare' | 'cause') {
    if (!target) return
    a.setModal(undefined)
    a.compare(source, target, intent)
  }
  return (
    <>
      <label>
        与「{a.all.get(source)?.title}」关联的概念
        <select value={target} disabled={!options.length} onChange={(e) => setTarget(e.target.value)}>
          {options.map((c) => (
            <option value={c.id} key={c.id}>
              {c.title} · {c.domain_tag}
            </option>
          ))}
        </select>
      </label>
      <div className="form-foot">
        <button
          className="btn"
          disabled={!target}
          onClick={() => {
            if (!target) return
            a.setModal(undefined)
            a.connectDirect(source, target)
          }}
        >
          直接连线
        </button>
        <button className="btn" disabled={!target} onClick={() => connect('cause')}>
          推导因果
        </button>
        <button className="btn primary" disabled={!target} onClick={() => connect('compare')}>
          对比异同
        </button>
      </div>
    </>
  )
}
function Merge({ app: a, proposals: p }: { app: Controller; proposals: Proposals }) {
  const [skipped, set] = useState<number[]>([])
  const domainProposals = p.domain_proposals ?? []
  const [customDomains, setCustomDomains] = useState<Record<string, string>>(() =>
    Object.fromEntries(domainProposals.map((d) => [d.concept_id, d.domain_tag])),
  )
  const brainDomains = [...new Set(a.ws.global_concepts.map((c) => c.domain_tag).filter(Boolean))]
  const mergeCount = p.merge_proposals.length
  const linkCount = p.cross_links.length
  const total = mergeCount + linkCount + domainProposals.length
  const toggle = (i: number, checked: boolean) =>
    set(checked ? skipped.filter((k) => k !== i) : [...skipped, i])
  const effectiveDomain = (id: string, original: string) => {
    const idx = domainProposals.findIndex((d) => d.concept_id === id)
    if (idx < 0 || skipped.includes(mergeCount + linkCount + idx)) return original
    return customDomains[id]?.trim() || domainProposals[idx].domain_tag
  }
  return (
    <>
      <p>确认后，{a.drafts.length} 个草稿概念将进入知识大脑。取消勾选的合并或分类项会保留原状。</p>
      <div className="draft-list">
        {a.drafts.map((c) => (
          <span key={c.id}>
            {c.title}
            <small> · {effectiveDomain(c.id, c.domain_tag)}</small>
          </span>
        ))}
      </div>
      {total ? (
        <div className="proposals">
          {p.merge_proposals.map((item, i) => (
            <label key={'m-' + i}>
              <input
                type="checkbox"
                checked={!skipped.includes(i)}
                onChange={(ev) => toggle(i, ev.target.checked)}
              />
              <span>
                <b>
                  合并 · {a.all.get(item.source)?.title} → {a.all.get(item.target)?.title}
                </b>
                <p>{item.reason}</p>
              </span>
            </label>
          ))}
          {p.cross_links.map((item, i) => {
            const idx = mergeCount + i
            return (
              <label key={'l-' + i}>
                <input
                  type="checkbox"
                  checked={!skipped.includes(idx)}
                  onChange={(ev) => toggle(idx, ev.target.checked)}
                />
                <span>
                  <b>
                    关联 · {a.all.get(item.source)?.title} → {a.all.get(item.target)?.title}
                  </b>
                  <p>{item.label}</p>
                </span>
              </label>
            )
          })}
          {domainProposals.map((item, i) => {
            const idx = mergeCount + linkCount + i
            const checked = !skipped.includes(idx)
            const concept = a.all.get(item.concept_id)
            const targetTag = customDomains[item.concept_id] ?? item.domain_tag
            return (
              <div className="proposal-row" key={'d-' + item.concept_id}>
                <label>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(ev) => toggle(idx, ev.target.checked)}
                  />
                  <span>
                    <b>
                      分类 · {concept?.title}：{concept?.domain_tag || '未分类'} →{' '}
                      {targetTag || item.domain_tag}
                    </b>
                    <p>{item.reason}</p>
                  </span>
                </label>
                {checked && (
                  <input
                    className="domain-edit"
                    type="text"
                    list="brain-domain-options"
                    aria-label={concept?.title + ' 归属领域'}
                    maxLength={24}
                    value={targetTag}
                    onChange={(ev) =>
                      setCustomDomains((prev) => ({ ...prev, [item.concept_id]: ev.target.value }))
                    }
                  />
                )}
              </div>
            )
          })}
          <datalist id="brain-domain-options">
            {brainDomains.map((tag) => (
              <option key={tag} value={tag} />
            ))}
          </datalist>
        </div>
      ) : (
        <p>未发现需要合并的重复概念、新的跨画布关联或分类调整。</p>
      )}
      <div className="form-foot">
        <button className="btn" onClick={() => a.setModal(undefined)}>
          取消
        </button>
        <button
          className="btn primary"
          onClick={() => {
            a.merge({
              merge_proposals: p.merge_proposals.filter((_, i) => !skipped.includes(i)),
              cross_links: p.cross_links.filter((_, i) => !skipped.includes(mergeCount + i)),
              domain_proposals: domainProposals
                .filter((_, i) => !skipped.includes(mergeCount + linkCount + i))
                .map((d) => ({ ...d, domain_tag: customDomains[d.concept_id]?.trim() || d.domain_tag })),
            })
            a.setModal(undefined)
          }}
        >
          <BrainCircuit />
          确认入脑
        </button>
      </div>
    </>
  )
}

export function Dialogs({ app: a }: { app: Controller }) {
  const modal = a.modal
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (modal) ref.current?.showModal()
  }, [modal])
  function close() {
    if (a.restoring) return
    if (a.busy && modal?.type === 'import') a.cancel()
    a.setModal(undefined)
  }
  if (!modal) return null
  const title =
    'title' in modal
      ? modal.title
      : {
          import: '导入新资料',
          merge: '入脑确认单',
          workspace: '导入工作区 JSON',
          help: '使用帮助',
          service: '服务状态',
          drafts: '选择待沉淀的画布',
          link: '关联其他概念',
        }[modal.type]
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog-inner">
        <div className="flex items-center justify-between mb-4">
          <h2>{title}</h2>
          <IconButton label="关闭" onClick={close}>
            <X />
          </IconButton>
        </div>
        {modal.type === 'import' && <Import app={a} initial={modal.file} />}
        {modal.type === 'workspace' && <Restore app={a} incoming={modal.incoming} />}
        {modal.type === 'link' && <LinkConcept app={a} source={modal.source} />}
        {modal.type === 'drafts' && (
          <div className="draft-choices">
            {a.unsynced.map(({ canvas, count }) => (
              <button
                key={canvas.canvas_id}
                onClick={() => {
                  close()
                  a.weave(canvas)
                }}
              >
                <span className="truncate">{canvas.title}</span>
                <b>{count} 个草稿</b>
              </button>
            ))}
          </div>
        )}
        {modal.type === 'merge' && <Merge app={a} proposals={modal.proposals} />}
        {modal.type === 'confirm' && (
          <>
            <p>{modal.body}</p>
            <div className="form-foot">
              <button className="btn" onClick={close}>
                取消
              </button>
              <button
                className={'btn ' + modal.tone}
                onClick={() => {
                  modal.onOk()
                  close()
                }}
              >
                {modal.action}
              </button>
            </div>
          </>
        )}
        {modal.type === 'edit' && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              const values = modal.fields.map((_, i) => String(form.get('field' + i)).trim())
              if (values.some((v, i) => !v && !modal.fields[i].optional)) {
                a.notify('请填写完整内容')
                return
              }
              modal.save(values)
              close()
            }}
          >
            {modal.hint && <p className="notice info">{modal.hint}</p>}
            {modal.fields.map((f, i) => {
              const listId = !f.lines && f.suggestions?.length ? 'field-suggestions-' + i : undefined
              const props = {
                autoFocus: i === 0,
                name: 'field' + i,
                defaultValue: f.value,
                required: !f.optional,
              }
              return (
                <label key={i}>
                  {f.label}
                  {f.lines ? (
                    <textarea {...props} rows={f.lines} />
                  ) : (
                    <>
                      <input {...props} list={listId} />
                      {listId && (
                        <datalist id={listId}>
                          {f.suggestions!.map((item) => (
                            <option key={item} value={item} />
                          ))}
                        </datalist>
                      )}
                    </>
                  )}
                </label>
              )
            })}
            <div className="form-foot">
              <button type="button" className="btn" onClick={close}>
                取消
              </button>
              <button className="btn primary">保存</button>
            </div>
          </form>
        )}
        {modal.type === 'service' && (
          <div className="help">
            <h3>
              {a.serviceLabel}
              {a.health?.model ? ' · ' + a.health.model : ''}
            </h3>
            {a.probe === 'idle' && (
              <p>{a.health?.detail ?? '请在项目目录运行 start.cmd，启动前后端服务。'}</p>
            )}
            {a.health?.mode === 'model' && a.health.status === 'ok' ? (
              <p>点击测试会向模型发送一次极短的对话请求，最多生成 5 个 token，不发送学习资料。</p>
            ) : (
              <p>
                在 backend/.env 填写 LLM_API_KEY、LLM_MODEL_ID 和服务地址 LLM_BASE_URL 后重启后端。也支持
                OPENAI_* 配置。
              </p>
            )}
            {a.probeDetail && (
              <p className="notice info" role="status">
                {a.probeDetail}
              </p>
            )}
            <div className="flex gap-2">
              <button className="btn" disabled={a.probe === 'testing'} onClick={a.ping}>
                刷新配置
              </button>
              <button
                className="btn primary"
                disabled={a.health?.mode !== 'model' || a.health.status !== 'ok' || a.probe === 'testing'}
                onClick={() => void a.testConnection()}
              >
                {a.probe === 'testing' ? '测试中…' : '测试连通性'}
              </button>
            </div>
            <h3>工作区 · {a.saveStatus}</h3>
            <p>修改自动保存在项目的 data/workspace.json，浏览器缓存可在断线时暂存修改。</p>
          </div>
        )}
        {modal.type === 'help' && (
          <div className="help">
            <h3>鼠标交互</h3>
            <div className="shortcut-grid">
              <span>左键单击 / 双击</span>
              <span>选卡查看详情 / 双击编辑概念；拖动空白处平移</span>
              <span>中键拖动 / 按住空格</span>
              <span>任意模式下随时平移画布；滚轮缩放视野</span>
              <span>右键单击</span>
              <span>在卡片、连线或画布空白处唤出上下文菜单</span>
              <span>边缘圆点拖拽 / 工具拖入</span>
              <span>拖到另一张卡对比或推导因果；拖入类比或自测</span>
            </div>
            <h3>键盘快捷键</h3>
            <div className="shortcut-grid">
              <span>
                <kbd>Ctrl</kbd> <kbd>K</kbd> / <kbd>F</kbd>
              </span>
              <span>搜索并定位概念</span>
              <span>
                <kbd>V</kbd> / <kbd>H</kbd> / <kbd>S</kbd>
              </span>
              <span>切换选择 / 平移 / 框选工具</span>
              <span>
                <kbd>+</kbd> <kbd>-</kbd> / <kbd>0</kbd> / <kbd>Ctrl</kbd> <kbd>0</kbd>
              </span>
              <span>缩放画布 / 适应全图 / 恢复 100%</span>
              <span>
                <kbd>1</kbd>–<kbd>4</kbd>
              </span>
              <span>快速标注选中概念：未学习 / 薄弱 / 模糊 / 已掌握</span>
              <span>
                <kbd>E</kbd> / <kbd>A</kbd> / <kbd>Q</kbd> / <kbd>C</kbd> / <kbd>L</kbd> / <kbd>F</kbd>
              </span>
              <span>编辑 / 类比 / 追问 / 讨论 / 关联 / 聚焦选中概念</span>
              <span>
                <kbd>N</kbd> / <kbd>I</kbd> / <kbd>]</kbd> / <kbd>M</kbd> / <kbd>?</kbd>
              </span>
              <span>新建概念 / 导入资料 / 侧栏 / 小地图 / 帮助</span>
              <span>
                <kbd>Ctrl</kbd> <kbd>A</kbd> · <kbd>Ctrl</kbd> <kbd>Z</kbd> · <kbd>Del</kbd>
              </span>
              <span>全选 / 撤销重做 / 删除或移出选中概念</span>
            </div>
            <h3>复习模式</h3>
            <div className="shortcut-grid">
              <span>
                <kbd>←</kbd> / <kbd>→</kbd>
              </span>
              <span>切换概念。点击底部完成按钮才会计入进度</span>
              <span>
                <kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd>
              </span>
              <span>标为薄弱 / 模糊 / 已掌握</span>
              <span>
                <kbd>Space</kbd> / <kbd>Esc</kbd>
              </span>
              <span>切换自测遮罩 / 关闭浮层或退出复习</span>
            </div>
            <h3>数据保留</h3>
            <p>
              虚线卡片是草稿。沉淀后，所有画布共享概念和笔记。数据自动保存到项目的
              data/workspace.json，可从顶栏数据菜单导入或导出 JSON。
            </p>
          </div>
        )}
        {a.toast && (
          <div role="alert" className="form-error">
            {a.toast}
          </div>
        )}
      </div>
    </dialog>
  )
}
