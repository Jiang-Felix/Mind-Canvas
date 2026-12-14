import { useEffect, useMemo, useState } from 'react'
import type { appendGraph, Workspace } from './model'

type Batch = ReturnType<typeof appendGraph>
type Flash = Pick<Batch, 'addedIds' | 'edgeIds' | 'reusedIds'> & { until: number }
type Notice = Batch & { canRevert: boolean; focusIds: string[] }

// Keep visual feedback out of undo history and out of the persisted workspace.
export function useImportFeedback(ws: Workspace) {
  const [flashes, setFlashes] = useState<Flash[]>([])
  const [notice, setNotice] = useState<Notice>()
  const first = flashes[0]
  useEffect(() => {
    if (!first) return
    const timer = window.setTimeout(
      () => {
        setFlashes((items) => items.filter((item) => item !== first && item.until > Date.now()))
      },
      Math.max(0, first.until - Date.now()),
    )
    return () => window.clearTimeout(timer)
  }, [first])
  useEffect(() => {
    if (!notice) return
    // Never let a stale shortcut undo an edit made after the import.
    if (ws !== notice.workspace) {
      setNotice(undefined)
      return
    }
    const timer = window.setTimeout(() => setNotice(undefined), 9000)
    return () => window.clearTimeout(timer)
  }, [notice, ws])

  const highlights = useMemo(
    () => ({
      nodes: new Set(flashes.flatMap((item) => item.addedIds)),
      reused: new Set(flashes.flatMap((item) => item.reusedIds)),
      edges: new Set(flashes.flatMap((item) => item.edgeIds)),
    }),
    [flashes],
  )

  function record(batch: Batch, previous: Workspace) {
    const { addedIds, reusedIds, edgeIds, anchorIds } = batch
    const focusIds = [...new Set([...addedIds, ...anchorIds, ...reusedIds])]
    setFlashes((items) => [...items, { addedIds, reusedIds, edgeIds, until: Date.now() + 5000 }])
    setNotice({ ...batch, canRevert: batch.workspace !== previous, focusIds })
  }
  function clear() {
    setNotice(undefined)
    setFlashes([])
  }
  return {
    highlights,
    notice: notice?.workspace === ws ? notice : undefined,
    record,
    clear,
    dismiss: () => setNotice(undefined),
  }
}
