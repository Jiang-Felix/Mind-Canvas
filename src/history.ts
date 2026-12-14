import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Workspace } from './model'
import {
  conflictMessage,
  identical,
  loadWorkspace,
  saveWorkspace,
  WorkspaceCache,
  WorkspaceConflict,
  WorkspaceSyncError,
  type Revision,
} from './persistence'
import { example } from './seed'

// Serialize revision checks and writes, but apply each edit synchronously to the
// history and cache. Edits made during a PUT remain dirty against its new revision.
export class WorkspaceHistory {
  private readonly cache = new WorkspaceCache()
  private readonly subscribers = new Set<() => void>()
  private past: Workspace[] = []
  private future: Workspace[] = []
  private queue = Promise.resolve()
  private boot?: Promise<void>
  private revision: Revision = null
  private stored?: Workspace
  private pending?: Workspace
  private dirty = false
  private legacy = false
  private conflict = false
  private failure = ''
  private syncIssue?: { id: number; message: string; detail: string }
  private issueSeq = 0
  private ws = example
  private ready = false
  private snapshot = this.describe()

  private status() {
    if (!this.ready) return '正在载入…'
    if (this.conflict) return this.cache.damaged ? '缓存损坏' : '版本冲突'
    if (this.failure) {
      if (this.cache.error) return '同步失败'
      return this.dirty || this.revision ? '浏览器缓存' : '服务未连接'
    }
    if (this.dirty) return '正在保存…'
    return this.revision ? '已保存到服务器' : '示例工作区'
  }

  private describe() {
    return {
      ws: this.ws,
      ready: this.ready,
      conflict: this.conflict,
      error: [this.failure, this.cache.error].filter(Boolean).join(' '),
      syncIssue: this.syncIssue,
      saveStatus: this.status(),
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
    }
  }

  private emit() {
    this.snapshot = this.describe()
    for (const notify of this.subscribers) notify()
  }
  getSnapshot = () => this.snapshot
  subscribe = (notify: () => void) => {
    this.subscribers.add(notify)
    return () => {
      this.subscribers.delete(notify)
    }
  }
  private enqueue<T>(work: () => Promise<T>) {
    const result = this.queue.then(work)
    this.queue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  private cacheCurrent(discard = false) {
    if (this.dirty || this.revision)
      this.cache.write({ workspace: this.ws, revision: this.revision, dirty: this.dirty }, discard)
    else if (discard) this.cache.write(null, true)
  }
  private fail(error: unknown) {
    if (error instanceof WorkspaceConflict) this.conflict = true
    this.failure = error instanceof Error ? error.message : '工作区同步失败。'
    if (error instanceof WorkspaceSyncError) {
      console.warn('[MindCanvas] 工作区同步校验或服务异常:', error.rawDetail)
      this.syncIssue = { id: ++this.issueSeq, message: this.failure, detail: error.rawDetail }
    } else if (error instanceof Error && !(error instanceof WorkspaceConflict)) {
      console.warn('[MindCanvas] 工作区同步失败:', error.message)
    }
    this.emit()
  }

  start = () => {
    this.boot ??= this.enqueue(async () => {
      const local = this.cache.read()
      if (local) {
        this.ws = local.workspace
        this.revision = local.revision
        this.dirty = local.dirty
        this.legacy = local.legacy
      }
      await this.load(false)
      if (this.cache.damaged) this.conflict = true
      this.ready = true
      this.emit()
    })
    return this.boot
  }

  private async load(discard: boolean) {
    const before = this.ws
    try {
      const remote = await loadWorkspace()
      if (discard && before !== this.ws) throw new Error('载入期间产生了新编辑，请重试。')
      const hasPending = this.dirty && !(this.legacy && remote.workspace)
      const same = remote.workspace
        ? (this.dirty || this.ready) && identical(this.ws, remote.workspace)
        : !this.dirty && this.ws === example
      if (!discard && hasPending && !same) {
        if (remote.revision !== this.revision) throw new WorkspaceConflict()
        this.stored = remote.workspace ?? undefined
        await this.flush()
        return
      }
      if (!discard && !remote.workspace && this.revision !== null) throw new WorkspaceConflict()
      if (discard || !same) {
        this.ws = remote.workspace ?? example
        this.past = []
        this.future = []
      }
      this.revision = remote.revision
      this.stored = remote.workspace ?? undefined
      this.dirty = false
      this.legacy = false
      this.failure = ''
      this.syncIssue = undefined
      this.conflict = false
      this.cacheCurrent(discard)
      this.emit()
    } catch (error) {
      this.fail(error)
    }
  }

  private async flush() {
    const sent = this.ws
    this.pending = sent
    try {
      this.revision = (await saveWorkspace(sent, this.revision)).revision
    } catch (error) {
      // Reloading the page can race with an earlier PUT of the same cache entry.
      const latest = error instanceof WorkspaceConflict ? await loadWorkspace().catch(() => null) : null
      if (!latest?.workspace || !identical(sent, latest.workspace)) return this.fail(error)
      this.revision = latest.revision
    } finally {
      this.pending = undefined
    }
    this.stored = sent
    this.dirty = this.ws !== sent
    this.legacy = false
    this.failure = ''
    this.syncIssue = undefined
    this.cacheCurrent()
    this.emit()
  }

  private change(next: Workspace) {
    this.ws = next
    this.dirty = true
    this.legacy = false
    this.cacheCurrent()
    this.emit()
    void this.enqueue(async () => {
      if (this.dirty && !this.conflict && !this.failure) await this.flush()
    })
  }
  private remember() {
    this.past = [...this.past.slice(-39), this.ws]
    this.future = []
  }
  commit = (change: (ws: Workspace) => Workspace) => {
    const next = change(this.ws)
    if (next === this.ws) return
    this.remember()
    this.change(next)
  }
  private restoreSnapshot(snapshot: Workspace) {
    // The server preserves fields omitted by legacy clients. Rapid undo/redo
    // may skip writing an intermediate clear or even a whole canvas deletion.
    // Account for both the last saved version and a PUT still in flight.
    const conversations = new Set<string>()
    const reviews = new Set<string>()
    const sources = new Set<string>()
    const priorities = new Set<string>()
    let brainReview = false
    for (const version of new Set([this.ws, this.stored, this.pending])) {
      if (!version) continue
      if (version.brain_review_session) brainReview = true
      for (const c of version.canvases) {
        if (c.chat_messages?.length) conversations.add(c.canvas_id)
        if (c.review_session) reviews.add(c.canvas_id)
      }
      for (const c of version.global_concepts) if (c.source_chat_ref) sources.add(c.id)
      for (const e of version.global_edges) if (e.priority) priorities.add(e.id)
    }
    if (!brainReview && !conversations.size && !reviews.size && !sources.size && !priorities.size)
      return this.change(snapshot)
    this.change({
      ...snapshot,
      ...(brainReview && snapshot.brain_review_session === undefined ? { brain_review_session: null } : {}),
      canvases: snapshot.canvases.map((c) => ({
        ...c,
        ...(c.chat_messages === undefined && conversations.has(c.canvas_id) ? { chat_messages: [] } : {}),
        ...(c.review_session === undefined && reviews.has(c.canvas_id) ? { review_session: null } : {}),
      })),
      global_concepts: snapshot.global_concepts.map((c) =>
        c.source_chat_ref === undefined && sources.has(c.id) ? { ...c, source_chat_ref: null } : c,
      ),
      global_edges: snapshot.global_edges.map((e) =>
        e.priority === undefined && priorities.has(e.id) ? { ...e, priority: 'core' } : e,
      ),
    })
  }
  undo = () => {
    const previous = this.past.pop()
    if (!previous) return
    this.future.push(this.ws)
    this.restoreSnapshot(previous)
  }
  redo = () => {
    const next = this.future.pop()
    if (!next) return
    this.past.push(this.ws)
    this.restoreSnapshot(next)
  }

  retrySave = () =>
    this.enqueue(async () => {
      if (this.conflict) return
      if (this.failure) await this.load(false)
      else if (this.dirty) await this.flush()
      else if (this.cache.error) {
        this.cacheCurrent()
        this.emit()
      }
    })
  reloadFromServer = () => this.enqueue(() => this.load(true))

  restoreBackup = (next: Workspace) => {
    const previous = this.ws
    return this.enqueue(async () => {
      if (this.conflict) throw new Error(this.cache.error || conflictMessage)
      if (this.ws !== previous) throw new Error('工作区已更改，请重新选择导入文件。')
      // Persist pending edits first. The backend backs up exactly this revision
      // (or the unsaved example on first creation) before replacing it atomically.
      if (this.dirty) await this.flush()
      if (this.dirty || this.conflict) throw new Error(this.failure || '有尚未保存的修改，请重试。')
      try {
        const result = await saveWorkspace(next, this.revision, previous)
        if (this.ws !== previous) throw new WorkspaceConflict()
        if (this.ws !== next) this.remember()
        this.ws = next
        this.stored = next
        this.dirty = false
        this.revision = result.revision
        this.failure = ''
        this.syncIssue = undefined
        this.cacheCurrent()
        this.emit()
        return { backup_path: result.backup_path }
      } catch (error) {
        this.fail(error)
        throw error
      }
    })
  }
}

export function useHistory() {
  const [store] = useState(() => new WorkspaceHistory())
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  useEffect(() => {
    void store.start()
    window.addEventListener('online', store.retrySave)
    return () => window.removeEventListener('online', store.retrySave)
  }, [store])
  useEffect(() => {
    if (!state.ready || state.conflict || !state.error) return
    const timer = window.setInterval(store.retrySave, 10000)
    return () => window.clearInterval(timer)
  }, [store, state.ready, state.conflict, state.error])
  const { commit, undo, redo, restoreBackup, retrySave, reloadFromServer } = store
  return { ...state, commit, undo, redo, restoreBackup, retrySave, reloadFromServer }
}
