import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type Trace, type Health } from './api'
import { uid } from './model'

type Run = {
  id: string
  name: string
  title: string
  time: string
  trace?: Trace
  output?: unknown
  error?: string
}
type Job = { name: string; target?: string; title: string; stream: string }
export type Operation = 'analogy' | 'ask' | 'focus'

export function useAgents(notify: (message: string) => void) {
  const [health, setHealth] = useState<Health>()
  const [probe, setProbe] = useState<'idle' | 'testing' | 'connected' | 'failed'>('idle')
  const [probeDetail, setProbeDetail] = useState('')
  const [runs, setRuns] = useState<Run[]>([])
  const [busy, setBusy] = useState<Job>()
  const abort = useRef<AbortController | null>(null)
  function ping() {
    setProbe('idle')
    setProbeDetail('')
    api
      .health()
      .then(setHealth)
      .catch(() => setHealth(undefined))
  }
  async function testConnection() {
    if (probe === 'testing') return
    setProbe('testing')
    setProbeDetail('')
    try {
      const result = await api.testConnection(AbortSignal.timeout(15000))
      setProbe(result.mode === 'model' && result.status === 'ok' ? 'connected' : 'failed')
      setProbeDetail(result.detail)
    } catch (error) {
      setProbe('failed')
      setProbeDetail(error instanceof Error ? error.message : '连接测试失败，请稍后重试。')
    }
  }
  const serviceLabel = !health
    ? '服务未连接'
    : health.status === 'degraded'
      ? '配置不完整'
      : health.mode === 'local'
        ? '演示模式'
        : probe === 'connected'
          ? '模型已连接'
          : probe === 'testing'
            ? '正在测试'
            : probe === 'failed'
              ? '连接未通过'
              : '已配置（模型模式）'
  useEffect(() => {
    ping()
    return () => abort.current?.abort()
  }, [])
  async function run<T extends { trace: Trace }>(
    name: string,
    title: string,
    target: string | undefined,
    request: (signal: AbortSignal, write: (delta: string) => void) => Promise<T>,
    success: (value: T) => void,
  ) {
    if (abort.current) {
      notify('请等待当前任务完成，或先取消任务')
      return
    }
    const controller = new AbortController()
    abort.current = controller
    const id = uid()
    const task = { id, name, title, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) }
    setRuns((prev) => [task, ...prev].slice(0, 50))
    setBusy({ name, title, target, stream: '' })
    const update = (data: Partial<Run>) =>
      setRuns((prev) => prev.map((t) => (t.id === id ? { ...t, ...data } : t)))
    try {
      const result = await request(controller.signal, (delta) => {
        setBusy((job) => job && { ...job, stream: delta ? job.stream + delta : '' })
      })
      controller.signal.throwIfAborted()
      const { trace, ...output } = result
      success(result)
      update({ trace, output })
      if (!health || health.mode !== trace.mode || health.status !== 'ok') ping()
      else if (trace.mode === 'model') {
        setProbe('connected')
        setProbeDetail('已成功完成模型调用。')
      }
    } catch (e) {
      const error = controller.signal.aborted
        ? '任务已取消'
        : e instanceof Error
          ? e.message
          : '请求失败，请重试'
      update({ error })
      notify(error)
    } finally {
      setBusy(undefined)
      abort.current = null
    }
  }
  const recordLog = useCallback((name: string, title: string, error: string) => {
    const entry: Run = {
      id: uid(),
      name,
      title,
      time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      error,
    }
    setRuns((prev) => [entry, ...prev].slice(0, 50))
  }, [])
  return {
    health,
    ping,
    testConnection,
    probe,
    probeDetail,
    serviceLabel,
    runs,
    setRuns,
    recordLog,
    busy,
    run,
    cancel: () => abort.current?.abort(),
  }
}
