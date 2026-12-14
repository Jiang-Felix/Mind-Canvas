import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkspaceHistory } from './history'
import { cacheKey, humanizeWorkspaceError, identical, readLegacyWorkspace } from './persistence'
import { brainIds, consolidate, mergeWorkspaces, parseWorkspace, removeCanvas, type Workspace } from './model'
import { example } from './seed'
import { createReviewSession } from './review'

const oldKey = 'mindcanvas.workspace.v1'
function renamed(name: string) {
  const next = structuredClone(example)
  next.canvases[0].title = name
  return next
}
const remote = renamed('服务器')
const local = renamed('浏览器')
const imported = renamed('备份')
function withProgress() {
  const ws = renamed('复习')
  const steps = ['ar', 'kv'].map((concept_id) => ({ concept_id, reason: '测试', priority: 1 }))
  const session = createReviewSession(steps, new Map(ws.global_concepts.map((c) => [c.id, c])), 1, ['ar'])!
  ws.canvases[0].review_session = session
  ws.brain_review_session = structuredClone(session)
  return ws
}
const fetcher = vi.fn<typeof fetch>()
const get = (workspace: Workspace | null = null, revision: string | null = null) =>
  Response.json({ workspace, revision })
const receipt = (revision: string, backup_path?: string) => Response.json({ revision, backup_path })
const writes = () =>
  fetcher.mock.calls
    .filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => JSON.parse(String(init?.body)))
const cache = () => JSON.parse(localStorage.getItem(cacheKey)!)
let h: WorkspaceHistory
beforeEach(() => {
  const entries = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  })
  vi.stubGlobal('fetch', fetcher.mockReset())
  h = new WorkspaceHistory()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it('does not save the example, including an untouched cache from an older release', async () => {
  localStorage.setItem(oldKey, JSON.stringify(example))
  fetcher.mockResolvedValueOnce(get())
  await Promise.all([h.start(), h.start()])
  expect(h.getSnapshot()).toMatchObject({ ws: example, ready: true, canUndo: false, error: '' })
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(cache()).toBeNull()
  expect(readLegacyWorkspace()).toBeNull()
})

it('服务端补齐空对话和溯源字段时与旧版缓存等价，真实溯源不能忽略', () => {
  const fromServer = structuredClone(example)
  fromServer.canvases[0].chat_messages = []
  fromServer.global_concepts[0].source_chat_ref = null
  expect(identical(example, fromServer)).toBe(true)
  fromServer.global_concepts[0].source_chat_ref = {
    canvas_id: 'inference',
    message_id: 'q1',
    excerpt: '学习记录',
  }
  expect(identical(example, fromServer)).toBe(false)
})

it('compares optional reviews and dictionaries independently of JSON key order without ignoring progress', () => {
  const empty = structuredClone(example)
  empty.canvases[0].review_session = null
  empty.brain_review_session = null
  expect(identical(empty, example)).toBe(true)
  expect(mergeWorkspaces(example, empty)).toBe(example)
  const local = withProgress()
  local.brain_positions = { ar: { x: 0, y: 30 }, kv: { x: 5, y: 2 } }
  const remote = structuredClone(local)
  remote.brain_positions = { kv: { x: 5, y: 2 }, ar: { x: 0, y: 30 } }
  remote.brain_review_session!.initial_mastery = { kv: 'vague', ar: 'mastered' }
  remote.canvases[0].review_session!.initial_mastery = { kv: 'vague', ar: 'mastered' }
  expect(identical(local, remote)).toBe(true)
  expect(mergeWorkspaces(local, remote)).toBe(local)
  remote.brain_review_session!.completed_node_ids = []
  expect(identical(local, remote)).toBe(false)
  remote.brain_review_session = local.brain_review_session
  remote.canvases[0].review_session!.current_index = 0
  expect(identical(local, remote)).toBe(false)
})

it('sends explicit clears through multiple rapid undos while the first review save is pending', async () => {
  let finish!: (r: Response) => void
  const pending = new Promise<Response>((resolve) => {
    finish = resolve
  })
  fetcher
    .mockResolvedValueOnce(get(remote, 'a'))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(receipt('c'))
    .mockResolvedValueOnce(receipt('d'))
  await h.start()
  const edited = withProgress()
  edited.canvases[0].chat_messages = [
    {
      id: 'm1',
      content: '对话',
      role: 'assistant',
      created_at: '2026-12-13T06:20:00Z',
      referenced_node_ids: [],
      crystallized_refs: [],
    },
  ]
  edited.global_concepts[0].source_chat_ref = { canvas_id: 'inference', message_id: 'm1', excerpt: '笔记' }
  edited.global_edges[0].priority = 'secondary'
  h.commit(() => local)
  h.commit(() => edited)
  await vi.waitFor(() => expect(writes()).toHaveLength(1))
  h.undo()
  h.undo()
  finish(receipt('b'))
  await h.retrySave()
  const after = writes()[1]
  expect(after.revision).toBe('b')
  expect(after.workspace.brain_review_session).toBeNull()
  expect(after.workspace.canvases[0]).toMatchObject({
    title: '服务器',
    review_session: null,
    chat_messages: [],
  })
  expect(after.workspace.canvases[1]).not.toHaveProperty('review_session')
  expect(after.workspace.global_concepts[0].source_chat_ref).toBeNull()
  expect(after.workspace.global_edges[0].priority).toBe('core')
  expect(cache()).toEqual({ workspace: after.workspace, revision: 'c', dirty: false })
  h.redo()
  h.redo()
  await h.retrySave()
  expect(writes()[2]).toEqual({ workspace: edited, revision: 'c' })
})

it('clears imported progress on undo even if a coalesced intermediate snapshot omitted the canvas', async () => {
  fetcher
    .mockResolvedValueOnce(get(remote, 'a'))
    .mockResolvedValueOnce(receipt('b'))
    .mockResolvedValueOnce(receipt('c', 'test.json'))
    .mockResolvedValueOnce(receipt('d'))
  await h.start()
  h.commit((ws) => removeCanvas(ws, 'inference'))
  await h.restoreBackup(withProgress())
  h.undo()
  h.undo()
  await h.retrySave()
  const after = writes().at(-1)!.workspace
  expect(after.brain_review_session).toBeNull()
  expect(after.canvases[0]).toMatchObject({ canvas_id: 'inference', review_session: null })
  expect(identical(after, remote)).toBe(true)
})

it('migrates edited browser work when there is no server workspace', async () => {
  localStorage.setItem(oldKey, JSON.stringify(local))
  fetcher.mockResolvedValueOnce(get()).mockResolvedValueOnce(receipt('a'))
  await h.start()
  expect(writes()).toEqual([{ workspace: local, revision: null }])
  expect(cache()).toEqual({ workspace: local, revision: 'a', dirty: false })
})

it('prefers existing server content and leaves older work untouched', async () => {
  localStorage.setItem(oldKey, JSON.stringify(local))
  fetcher.mockResolvedValueOnce(get(remote, 'b'))
  await h.start()
  expect(h.getSnapshot().ws).toEqual(remote)
  expect(writes()).toEqual([])
  expect(localStorage.getItem(oldKey)).toBe(JSON.stringify(local))
  expect(readLegacyWorkspace()).toEqual(local)
})

it('keeps a legacy copy available manually after deliberately loading an empty server', async () => {
  localStorage.setItem(oldKey, JSON.stringify(local))
  localStorage.setItem(cacheKey, JSON.stringify({ workspace: remote, revision: 'a', dirty: true }))
  fetcher.mockResolvedValueOnce(get()).mockResolvedValueOnce(get()).mockResolvedValueOnce(get())
  await h.start()
  expect(h.getSnapshot().conflict).toBe(true)
  await h.reloadFromServer()
  const reopened = new WorkspaceHistory()
  await reopened.start()
  expect(reopened.getSnapshot()).toMatchObject({ ws: example, error: '', conflict: false })
  expect(readLegacyWorkspace()).toEqual(local)
  expect(writes()).toEqual([])
})

it('never overwrites malformed browser data during automatic recovery', async () => {
  localStorage.setItem(cacheKey, '{')
  fetcher.mockResolvedValueOnce(get(remote, 'b')).mockResolvedValueOnce(get(remote, 'b'))
  await h.start()
  expect(h.getSnapshot().error).toContain('损坏')
  expect(h.getSnapshot().conflict).toBe(true)
  h.commit(() => local)
  await h.retrySave()
  expect(localStorage.getItem(cacheKey)).toBe('{')
  expect(writes()).toEqual([])
  await h.reloadFromServer()
  expect(h.getSnapshot()).toMatchObject({ ws: remote, error: '', conflict: false })
  expect(cache().workspace).toEqual(remote)
})

it('holds quick edits in cache and sends each PUT against the last acknowledged revision', async () => {
  let finish!: (r: Response) => void
  const pending = new Promise<Response>((resolve) => {
    finish = resolve
  })
  fetcher.mockResolvedValueOnce(get()).mockReturnValueOnce(pending).mockResolvedValueOnce(receipt('b'))
  await h.start()
  h.commit(() => local)
  await vi.waitFor(() => expect(writes()).toHaveLength(1))
  h.commit(() => imported)
  h.commit(() => remote)
  expect(cache()).toEqual({ workspace: remote, dirty: true, revision: null })
  finish(receipt('a'))
  await h.retrySave()
  expect(writes()).toEqual([
    { workspace: local, revision: null },
    { workspace: remote, revision: 'a' },
  ])
  expect(cache()).toEqual({ workspace: remote, dirty: false, revision: 'b' })
})

it('reopens an offline edit and syncs against its original revision on reconnect', async () => {
  fetcher.mockResolvedValueOnce(get(remote, 'a')).mockRejectedValueOnce(new Error('offline'))
  await h.start()
  h.commit(() => local)
  await vi.waitFor(() => expect(h.getSnapshot().error).toContain('无法连接'))
  const reopened = new WorkspaceHistory()
  fetcher
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(get(remote, 'a'))
    .mockResolvedValueOnce(receipt('b'))
  await reopened.start()
  expect(reopened.getSnapshot().ws).toEqual(local)
  await reopened.retrySave()
  expect(cache()).toEqual({ workspace: local, revision: 'b', dirty: false })
  expect(reopened.getSnapshot().error).toBe('')
})

it('protects a stale dirty cache until the user explicitly reloads', async () => {
  localStorage.setItem(cacheKey, JSON.stringify({ workspace: local, dirty: true, revision: 'a' }))
  fetcher.mockResolvedValueOnce(get(remote, 'b')).mockResolvedValueOnce(get(remote, 'b'))
  await h.start()
  await h.retrySave()
  expect(h.getSnapshot()).toMatchObject({ ws: local, conflict: true })
  expect(cache().workspace).toEqual(local)
  await expect(h.restoreBackup(imported)).rejects.toThrow()
  expect(writes()).toEqual([])
  await h.reloadFromServer()
  expect(h.getSnapshot()).toMatchObject({ ws: remote, conflict: false, error: '' })
  expect(cache().dirty).toBe(false)
})

it('recognizes an already saved edit after a missed response without resending it', async () => {
  localStorage.setItem(cacheKey, JSON.stringify({ workspace: local, revision: 'a', dirty: true }))
  fetcher.mockResolvedValueOnce(get(local, 'b'))
  await h.start()
  expect(h.getSnapshot()).toMatchObject({ ws: local, error: '', conflict: false })
  expect(cache()).toEqual({ workspace: local, revision: 'b', dirty: false })
  expect(writes()).toEqual([])
})

it('accepts the exact same pending edit saved concurrently by the previous page', async () => {
  fetcher
    .mockResolvedValueOnce(get(remote, 'a'))
    .mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(get(local, 'b'))
  await h.start()
  h.commit(() => local)
  await h.retrySave()
  expect(h.getSnapshot()).toMatchObject({ ws: local, error: '', conflict: false })
  expect(cache()).toEqual({ workspace: local, revision: 'b', dirty: false })
  expect(writes()).toHaveLength(1)
})

it('keeps an unsaved browser version when the server file is unreadable', async () => {
  localStorage.setItem(cacheKey, JSON.stringify({ workspace: local, revision: 'a', dirty: true }))
  fetcher.mockResolvedValueOnce(Response.json({ detail: '文件已损坏' }, { status: 500 }))
  await h.start()
  expect(h.getSnapshot()).toMatchObject({ ws: local, ready: true, error: '文件已损坏' })
  expect(cache().dirty).toBe(true)
  expect(writes()).toEqual([])
})

it('humanizes schema validation paths for users while preserving raw detail for diagnostics', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    expect(humanizeWorkspaceError('请检查「workspace.canvases.0.review_session」的内容与格式。', 422)).toBe(
      '复习进度暂未同步到服务器，本地已暂存（请重启 start.cmd 以加载新版后端后重试）',
    )
    expect(humanizeWorkspaceError('请检查「workspace.brain_review_session」的内容与格式。', 422)).toContain(
      '重启 start.cmd',
    )
    expect(
      humanizeWorkspaceError('请检查「workspace.canvases.0.review_session.status」的内容与格式。', 422),
    ).toBe('复习进度暂未同步到服务器，本地已暂存')
    expect(humanizeWorkspaceError('请检查「workspace.canvases.0.node_refs」的内容与格式。', 422)).toBe(
      '工作区暂未同步到服务器，本地已暂存，请稍后重试',
    )

    fetcher
      .mockResolvedValueOnce(get(remote, 'a'))
      .mockResolvedValueOnce(
        Response.json(
          { detail: '请检查「workspace.canvases.0.review_session」的内容与格式。' },
          { status: 422 },
        ),
      )
    await h.start()
    h.commit(() => local)
    await vi.waitFor(() => expect(h.getSnapshot().error).toContain('复习进度暂未同步到服务器，本地已暂存'))
    expect(h.getSnapshot().error).not.toContain('workspace.canvases')
    expect(h.getSnapshot().syncIssue?.detail).toContain('workspace.canvases.0.review_session')
    expect(warn).toHaveBeenCalled()
  } finally {
    warn.mockRestore()
  }
})

it('does not overwrite another tab after a conflict during an import', async () => {
  fetcher.mockResolvedValueOnce(get(remote, 'a')).mockResolvedValueOnce(Response.json({}, { status: 409 }))
  await h.start()
  await expect(h.restoreBackup(imported)).rejects.toThrow()
  expect(h.getSnapshot()).toMatchObject({ ws: remote, canUndo: false, conflict: true })
  expect(writes()).toEqual([{ workspace: imported, revision: 'a', backup: true }])
})

it('backs up the unsaved example on first import and supports immediate undo', async () => {
  fetcher
    .mockResolvedValueOnce(get())
    .mockResolvedValueOnce(receipt('a', 'backups/test.json'))
    .mockResolvedValueOnce(receipt('b'))
  await h.start()
  await expect(h.restoreBackup(imported)).resolves.toEqual({ backup_path: 'backups/test.json' })
  expect(h.getSnapshot()).toMatchObject({ ws: imported, canUndo: true })
  h.undo()
  await h.retrySave()
  expect(writes()).toEqual([
    { workspace: imported, revision: null, backup: true, backup_workspace: example },
    { workspace: example, revision: 'a' },
  ])
  expect(h.getSnapshot()).toMatchObject({ ws: example, canRedo: true })
})

it('flushes prior edits before import and never commits a failed backup', async () => {
  fetcher
    .mockResolvedValueOnce(get(remote, 'a'))
    .mockResolvedValueOnce(receipt('b'))
    .mockResolvedValueOnce(Response.json({ detail: '备份失败' }, { status: 500 }))
  await h.start()
  h.commit(() => local)
  await expect(h.restoreBackup(imported)).rejects.toThrow('备份失败')
  expect(writes()).toEqual([
    { workspace: local, revision: 'a' },
    { workspace: imported, revision: 'b', backup: true },
  ])
  expect(h.getSnapshot().ws).toEqual(local)
  expect(cache().workspace).toEqual(local)
})

it('requires the backend to confirm the backup before changing history', async () => {
  fetcher.mockResolvedValueOnce(get(remote, 'a')).mockResolvedValueOnce(receipt('b'))
  await h.start()
  await expect(h.restoreBackup(imported)).rejects.toThrow('未确认备份')
  expect(h.getSnapshot()).toMatchObject({ ws: remote, canUndo: false })
  expect(cache().workspace).toEqual(remote)
})

it('keeps forty undo steps and clears redo after a new edit', async () => {
  fetcher.mockResolvedValueOnce(get()).mockResolvedValueOnce(receipt('a'))
  await h.start()
  for (let i = 1; i <= 41; i++) h.commit(() => renamed(String(i)))
  for (let i = 0; i < 41; i++) h.undo()
  expect(h.getSnapshot()).toMatchObject({ ws: renamed('1'), canUndo: false, canRedo: true })
  h.redo()
  expect(h.getSnapshot().ws).toEqual(renamed('2'))
  h.commit(() => local)
  expect(h.getSnapshot().canRedo).toBe(false)
  await h.retrySave()
})

it('merges conflicting concepts, positions and references without mutating either source or duplicating reimports', () => {
  const current = structuredClone(example)
  current.brain_positions.kv = { x: 1, y: 2 }
  const incoming = renamed('导入版本')
  incoming.brain_positions.kv = { x: 9, y: 4 }
  incoming.global_concepts.find((c) => c.id === 'kv')!.notes = '导入笔记'
  const original = structuredClone([current, incoming])
  const merged = mergeWorkspaces(current, incoming)
  const copy = merged.canvases.find((c) => c.title === '导入版本')!
  const fork = merged.global_concepts.find((c) => c.notes === '导入笔记')!
  expect(fork.id).not.toBe('kv')
  expect(fork.source_canvas_ids).toEqual([copy.canvas_id])
  expect(copy.node_refs.map((n) => n.concept_id)).toContain(fork.id)
  expect(copy.edge_ids.some((id) => merged.global_edges.find((e) => e.id === id)?.target === fork.id)).toBe(
    true,
  )
  expect(merged.brain_positions[fork.id]).toEqual({ x: 9, y: 4 })
  expect(merged.brain_positions.kv).toEqual({ x: 1, y: 2 })
  expect(merged.global_concepts).toHaveLength(current.global_concepts.length + 1)
  expect(parseWorkspace(JSON.stringify(merged))).toEqual(merged)
  expect(mergeWorkspaces(merged, incoming)).toBe(merged)
  expect(mergeWorkspaces(merged, current)).toBe(merged)
  expect([current, incoming]).toEqual(original)
})

it('promotes shared drafts in every canvas and remaps approved merges before either source can be removed', () => {
  const combined = mergeWorkspaces(example, renamed('另一份资料'))
  const copy = combined.canvases.at(-1)!
  const synced = consolidate(combined, copy.canvas_id, {
    merge_proposals: [{ source: 'mqa', target: 'kv', reason: '同义' }],
    cross_links: [],
  })
  const remaining = removeCanvas(synced, copy.canvas_id)
  expect(remaining.canvases[0].node_refs).toContainEqual(
    expect.objectContaining({ concept_id: 'gqa', status: 'synced' }),
  )
  expect(remaining.canvases[0].node_refs.map((r) => r.concept_id)).not.toContain('mqa')
  expect(brainIds(remaining)).toContain('gqa')
  expect(brainIds(removeCanvas(remaining, 'inference'))).toContain('gqa')
  expect(parseWorkspace(JSON.stringify(remaining))).toEqual(remaining)
})
