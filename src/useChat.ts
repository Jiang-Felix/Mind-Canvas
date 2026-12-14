import { useEffect, useState } from 'react'
import { api } from './api'
import { appendMessages, attachExcerpt, crystallize, prepareExcerpt, type Extraction } from './chat'
import {
  uid,
  type Canvas,
  type ChatMessage,
  type Concept,
  type Edge,
  type SourceChatRef,
  type Workspace,
} from './model'
import type { useAgents } from './useAgents'

type Draft = { text: string; references: string[] }
type Options = {
  canvas?: Canvas
  active: boolean
  concepts: Concept[]
  edges: Edge[]
  busy: boolean
  run: ReturnType<typeof useAgents>['run']
  commit: (change: (w: Workspace) => Workspace) => void
  applyBatch: (change: (w: Workspace) => ReturnType<typeof crystallize>) => void
  openChat: (source?: SourceChatRef) => boolean
  locateNode: (id: string) => void
  notify: (message: string) => void
}

export function useChat({
  canvas,
  active,
  concepts,
  edges,
  busy,
  run,
  commit,
  applyBatch,
  openChat,
  locateNode,
  notify,
}: Options) {
  // Only completed turns enter the workspace. Keep unsent text and mentions
  // scoped to their own canvas when changing tabs or following a source link.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [pending, setPending] = useState<ChatMessage>()
  const [focusKey, setFocusKey] = useState(0)
  const [extractedKey, setExtractedKey] = useState(0)
  const [jump, setJump] = useState<{ messageId: string; canvasId: string }>()
  const [pulse, setPulse] = useState<{ id: string }>()
  const id = canvas?.canvas_id ?? ''
  const messages = canvas?.chat_messages ?? []
  const draft = drafts[id] ?? { text: '', references: [] }
  const available = new Set(concepts.map((c) => c.id))
  const references = draft.references.filter((ref) => available.has(ref))
  function update(part: Partial<Draft>) {
    setDrafts((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { text: '', references: [] }), ...part } }))
  }

  useEffect(() => {
    if (!active) {
      setJump(undefined)
      setFocusKey(0)
    }
  }, [active])
  useEffect(() => {
    setJump((target) => (target?.canvasId === id ? target : undefined))
    setPulse(undefined)
  }, [id])
  useEffect(() => {
    if (!pulse) return
    const timer = window.setTimeout(() => setPulse(undefined), 1900)
    return () => window.clearTimeout(timer)
  }, [pulse])

  function discuss(nodeId?: string) {
    if (!canvas || !openChat()) return
    setJump(undefined)
    if (nodeId && available.has(nodeId) && !references.includes(nodeId)) {
      update({ references: [...references, nodeId] })
    }
    setFocusKey((v) => v + 1)
  }

  function viewSource(source: SourceChatRef) {
    if (!openChat(source)) return
    setFocusKey(0)
    setJump({ messageId: source.message_id, canvasId: source.canvas_id })
  }

  function locate(nodeId: string) {
    if (!available.has(nodeId)) return notify('此概念已不在当前画布中')
    locateNode(nodeId)
    setPulse({ id: nodeId })
  }

  async function send(text = draft.text) {
    if (!id || !active || busy || pending || !text.trim()) return
    const turn: ChatMessage = {
      id: uid(),
      role: 'user',
      content: text.trim(),
      created_at: new Date().toISOString(),
      referenced_node_ids: references,
      crystallized_refs: [],
    }
    setJump(undefined)
    setPending(turn)
    update({ text })
    try {
      await run(
        '探索对话',
        turn.content.slice(0, 72),
        undefined,
        (signal, write) => api.chat(id, [...messages, turn], concepts, references, write, signal),
        ({ message }) => {
          const reply: ChatMessage = { ...message, referenced_node_ids: [], crystallized_refs: [] }
          commit((w) => appendMessages(w, id, [turn, reply]))
          update({ text: '', references: [] })
        },
      )
    } finally {
      setPending(undefined)
    }
  }

  function extract(selection: Extraction) {
    if (!canvas || !active || busy) return
    let source
    try {
      source = prepareExcerpt(messages, selection)
    } catch (error) {
      return notify(error instanceof Error ? error.message : '请选择需要提炼的内容')
    }
    const { text, context } = source
    void run(
      '提炼入画布',
      canvas.title,
      undefined,
      (signal) => api.append(text, concepts, edges, signal, context),
      (graph) => {
        if (!graph.nodes.length && !graph.reused_nodes.length && !graph.edges.length) {
          notify('没有提炼出概念，请选择包含定义或具体解释的片段。')
        } else {
          applyBatch((w) => crystallize(w, id, selection, graph))
        }
        setExtractedKey((v) => v + 1)
      },
    )
  }

  function attach(messageId: string, nodeId: string, excerpt: string) {
    const node = concepts.find((c) => c.id === nodeId)
    if (!node || !id || !active || busy) return
    try {
      let changed = false
      commit((w) => {
        const next = attachExcerpt(w, id, messageId, nodeId, excerpt)
        changed = next !== w
        return next
      })
      setPulse({ id: nodeId })
      notify(changed ? '已补充到「' + node.title + '」的笔记' : '这段内容已在笔记中')
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法补充笔记')
    }
  }

  return {
    text: draft.text,
    setText: (text: string) => update({ text }),
    references,
    setReferences: (ids: string[]) =>
      update({ references: [...new Set(ids)].filter((key) => available.has(key)) }),
    focusKey,
    extractedKey,
    jump: jump?.canvasId === id ? jump : undefined,
    pulse,
    pending,
    discuss,
    viewSource,
    locate,
    send,
    extract,
    attach,
  }
}
