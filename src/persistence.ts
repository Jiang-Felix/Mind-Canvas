import { identical, parseWorkspace, type Workspace } from './model'
import { example } from './seed'

export { identical }

export type Revision = string | null
type Snapshot = { workspace: Workspace; revision: Revision; dirty: boolean }
export const cacheKey = 'mindcanvas.workspace.v2'
const legacyKey = 'mindcanvas.workspace.v1'
export const conflictMessage = '工作区已在其他窗口更新。请先导出当前 JSON，再重新载入服务器版本。'
export class WorkspaceConflict extends Error {
  constructor(message = conflictMessage) {
    super(message)
  }
}

export class WorkspaceSyncError extends Error {
  readonly rawDetail: string
  readonly status: number
  constructor(message: string, rawDetail: string, status: number) {
    super(message)
    this.rawDetail = rawDetail
    this.status = status
  }
}

export function humanizeWorkspaceError(detail: string | undefined, status: number): string {
  const raw = (detail ?? '').trim()
  if (/review_session/i.test(raw)) {
    return status === 422 && /(?:canvases\.\d+\.review_session|brain_review_session)」/i.test(raw)
      ? '复习进度暂未同步到服务器，本地已暂存（请重启 start.cmd 以加载新版后端后重试）'
      : '复习进度暂未同步到服务器，本地已暂存'
  }
  if (
    /workspace(?:\.[a-z0-9_-]+)+/i.test(raw) ||
    /canvases\.\d+/i.test(raw) ||
    /global_(?:concepts|edges)/i.test(raw) ||
    /请检查「[a-z0-9_.-]+」/i.test(raw)
  ) {
    return '工作区暂未同步到服务器，本地已暂存，请稍后重试'
  }
  if (raw) return raw
  if (status >= 500) return '工作区服务暂时异常，本地已暂存，请稍后重试'
  return '工作区暂未同步到服务器，本地已暂存'
}

function isRevision(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw)
  if (
    (!isRevision(data.revision) && !(data.dirty && data.revision === null)) ||
    typeof data.dirty !== 'boolean'
  )
    throw new Error('无效缓存')
  return { ...data, workspace: parseWorkspace(JSON.stringify(data.workspace)) }
}

function parseLegacy(raw: string | null) {
  if (raw === null) return null
  const workspace = parseWorkspace(raw)
  // Previous releases wrote the examples even when they had never been edited.
  return identical(workspace, example) ? null : workspace
}

// Keep the older copy accessible even if another browser has already populated
// the server. Callers can preview it and opt in to a merge or replacement.
export function readLegacyWorkspace(): Workspace | null {
  try {
    return parseLegacy(localStorage.getItem(legacyKey))
  } catch {
    return null
  }
}

// Read and write the revision, dirty flag and data as a single localStorage entry.
// Keep the original v1 data untouched during migration.
export class WorkspaceCache {
  private previous: string | null = null
  damaged = false
  error = ''

  read() {
    let old: string | null
    try {
      this.previous = localStorage.getItem(cacheKey)
      old = this.previous === null ? localStorage.getItem(legacyKey) : null
    } catch {
      this.error = '无法访问浏览器缓存。'
      return null
    }
    try {
      // A deliberate reload of an empty server suppresses automatic migration,
      // but the original v1 copy remains available for a manual import.
      if (this.previous === 'null') return null
      if (this.previous !== null) return { ...parseSnapshot(this.previous), legacy: false }
      const workspace = parseLegacy(old)
      return workspace ? { workspace, revision: null, dirty: true, legacy: true } : null
    } catch {
      this.damaged = true
      this.error = '浏览器缓存已损坏，已暂停保存。请先导出当前 JSON，再重新载入。'
      return null
    }
  }

  write(snapshot: Snapshot | null, discard = false) {
    if (this.damaged && !discard) return
    try {
      const latest = localStorage.getItem(cacheKey)
      if (latest !== null && latest !== 'null' && latest !== this.previous && parseSnapshot(latest).dirty) {
        this.error = '其他窗口有未同步的更改，未覆盖其缓存。'
        return
      }
      const raw = JSON.stringify(snapshot)
      localStorage.setItem(cacheKey, raw)
      this.previous = raw
      this.damaged = false
      this.error = ''
    } catch {
      this.error = '浏览器缓存写入失败，请及时导出 JSON。'
    }
  }
}

async function request(body?: object) {
  let response: Response
  try {
    response = await fetch('/api/workspace', {
      method: body ? 'PUT' : 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(body ? 15000 : 5000),
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
  } catch {
    throw new Error('无法连接工作区服务，请检查后端是否启动。')
  }
  if (response.status === 409) throw new WorkspaceConflict()
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const rawDetail = typeof data?.detail === 'string' ? data.detail : `HTTP ${response.status}`
    throw new WorkspaceSyncError(
      humanizeWorkspaceError(typeof data?.detail === 'string' ? data.detail : undefined, response.status),
      `${response.status} · ${rawDetail}`,
      response.status,
    )
  }
  if (!data || typeof data !== 'object') throw new Error('工作区服务返回了无效数据。')
  return data
}

export async function loadWorkspace() {
  const { workspace, revision } = await request()
  if (workspace === null && revision === null) return { workspace: null, revision: null }
  if (!isRevision(revision)) throw new Error('工作区版本无效，已暂停同步。')
  return { workspace: parseWorkspace(JSON.stringify(workspace)), revision }
}

export async function saveWorkspace(workspace: Workspace, revision: Revision, backup?: Workspace) {
  const result = await request({
    workspace,
    revision,
    ...(backup ? { backup: true, backup_workspace: revision === null ? backup : undefined } : {}),
  })
  if (backup && (!isRevision(result.backup_path) || !isRevision(result.revision)))
    throw new WorkspaceConflict('服务器未确认备份，已暂停导入。请先导出当前 JSON，再重新载入。')
  if (!isRevision(result.revision)) throw new Error('服务器未确认写入，请检查工作区版本。')
  return { revision: result.revision, backup_path: (result.backup_path ?? '') as string }
}
