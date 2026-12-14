import { Graph, graphlib, layout as dagreLayout } from '@dagrejs/dagre'
import type { Edge } from './model'

export const cardSize = { width: 252, height: 154 } as const
const { width, height } = cardSize
const nodesep = 110,
  ranksep = 144
const pitchX = width + ranksep,
  pitchY = height + nodesep
type Positions = Record<string, { x: number; y: number }>

// Keep Dagre's order for normal ranks. For an overfull rank, advance the
// longest remaining prerequisite chains first and fill spare slots with leaves.
// Dagre orients cycles temporarily; match its direction when counting parents.
function balancedColumns(graph: Graph) {
  dagreLayout(graph)
  const nodes = graph
    .nodes()
    .sort((a, b) => graph.node(a).x - graph.node(b).x || graph.node(a).y - graph.node(b).y)
  const ranks = new Map<number, string[]>()
  for (const id of nodes) {
    const x = graph.node(id).x
    if (!ranks.has(x)) ranks.set(x, [])
    ranks.get(x)!.push(id)
  }
  const columns = Array.from(ranks.values())
  const limit = Math.min(5, Math.max(3, Math.ceil(Math.sqrt(nodes.length))))
  if (columns.every((column) => column.length <= limit)) return columns

  const children = new Map<string, string[]>()
  const parents = new Map(nodes.map((id) => [id, 0]))
  const depth = new Map<string, number>()
  for (const id of [...nodes].reverse()) {
    const next = graph.neighbors(id)!.filter((child) => graph.node(child).x > graph.node(id).x)
    children.set(id, next)
    for (const child of next) parents.set(child, parents.get(child)! + 1)
    depth.set(id, Math.max(0, ...next.map((child) => 1 + depth.get(child)!)))
  }
  const waiting = new Set<string>()
  const result: string[][] = []
  // Don't pull unrelated roots left of their natural rank. Only move excess
  // cards to the right, waiting for all their incoming edges to be placed.
  while (result.length < columns.length || waiting.size) {
    for (const id of columns[result.length] ?? []) waiting.add(id)
    const ready = [...waiting].filter((id) => parents.get(id) === 0)
    ready.sort(
      (a, b) =>
        depth.get(b)! - depth.get(a)! ||
        graph.node(a).x - graph.node(b).x ||
        graph.node(a).y - graph.node(b).y,
    )
    const count =
      depth.get(ready[0]) === 0 ? Math.ceil(ready.length / Math.ceil(ready.length / limit)) : limit
    const column = ready.slice(0, count).sort((a, b) => graph.node(a).y - graph.node(b).y)
    result.push(column)
    for (const id of column) {
      waiting.delete(id)
      for (const child of children.get(id)!) {
        parents.set(child, parents.get(child)! - 1)
      }
    }
  }
  return result
}

// Disconnected groups get independent ranks. Pack their bounding boxes from
// the top down so isolated cards don't stretch an otherwise compact diagram.
function packLane(graph: Graph, positions: Positions, top: number) {
  const groups = graphlib.alg
    .components(graph)
    .map((ids) => {
      if (ids.length === 1) return { columns: [ids], rows: 1, offset: () => 0 }
      const members = new Set(ids)
      const component = graph.filterNodes((id) => members.has(id))
      const columns = balancedColumns(component)
      const rows = Math.max(...columns.map((c) => c.length))
      const ys = ids.map((id) => component.node(id).y)
      const minY = Math.min(...ys)
      const scale = (rows - 1) / (Math.max(...ys) - minY || 1)
      const offset = (id: string) => Math.round(2 * (component.node(id).y - minY) * scale) / 2
      return { columns, rows, offset }
    })
    .sort((a, b) => b.rows - a.rows || b.columns.length - a.columns.length)
  const area = groups.reduce((sum, g) => sum + g.rows * g.columns.length, 0)
  const span = Math.max(Math.ceil(Math.sqrt(area * 1.15)), ...groups.map((g) => g.columns.length))
  const skyline = Array<number>(span).fill(0)
  for (const { columns, rows, offset } of groups) {
    let left = 0
    let base = Infinity
    for (let i = 0; i <= span - columns.length; i++) {
      const y = Math.max(...skyline.slice(i, i + columns.length))
      if (y < base) {
        left = i
        base = y
      }
    }
    columns.forEach((column, x) => {
      // Preserve Dagre's vertical alignment wherever space permits, leaving at
      // least a full row between neighbours for the quick-action toolbar.
      let previous = -1
      column.forEach((id, i) => {
        const row = Math.max(previous + 1, Math.min(offset(id), rows - column.length + i))
        positions[id] = { x: (left + x) * pitchX, y: top + (base + row) * pitchY }
        previous = row
      })
    })
    skyline.fill(base + rows, left, left + columns.length)
  }
  return top + (Math.max(...skyline) - 1) * pitchY + height
}

// Cross-domain bridges stay visible without pulling concepts out of their lanes.
export function layout(ids: string[], edges: Edge[], domains?: Record<string, string>) {
  const positions: Positions = {}
  const lanes = new Map<string, Graph>()
  for (const id of ids) {
    const domain = domains?.[id] ?? ''
    let graph = lanes.get(domain)
    if (!graph) {
      graph = new Graph().setGraph({ rankdir: 'LR', nodesep, ranksep })
      lanes.set(domain, graph)
    }
    graph.setNode(id, { width, height })
  }

  for (const { source, target, relation_type } of edges) {
    if (relation_type === 'compare' || relation_type === 'contrast' || relation_type === 'cross') continue
    const graph = lanes.get(domains?.[source] ?? '')
    if (source !== target && graph?.hasNode(source) && graph.hasNode(target)) {
      graph.setEdge(source, target, {})
    }
  }

  let top = 0
  for (const graph of lanes.values()) top = packLane(graph, positions, top) + 168
  return positions
}

// Lay out the incoming subgraph independently. Anchors on the old canvas must
// not influence its ranks or move the user's hand-positioned cards.
export function layoutAppended(
  ids: string[],
  edges: Edge[],
  existing: { x: number; y: number }[],
): Positions {
  const positions = layout(ids, edges)
  if (!ids.length || !existing.length) return positions
  const added = Object.values(positions)
  const centerY = (items: { y: number }[]) => {
    const ys = items.map((p) => p.y)
    return (Math.max(...ys) + Math.min(...ys) + height) / 2
  }
  const dx = Math.max(...existing.map((p) => p.x)) + width + 320 - Math.min(...added.map((p) => p.x))
  const dy = centerY(existing) - centerY(added)
  for (const point of added) {
    point.x += dx
    point.y += dy
  }
  return positions
}

// After a new consolidation, keep previously arranged cards fixed. A newly
// admitted card can land in a manual position, so find a free slot in its lane.
export function brainLayout(ids: string[], edges: Edge[], domains: Record<string, string>, saved: Positions) {
  if (ids.every((id) => saved[id])) return saved
  const automatic = layout(ids, edges, domains)
  if (!Object.keys(saved).length) return automatic
  const result = { ...saved }
  const occupied = Object.values(saved)
  for (const id of ids) {
    if (saved[id]) continue
    const p = automatic[id]
    const row = occupied.filter((q) => Math.abs(q.y - p.y) < pitchY).sort((a, b) => a.x - b.x)
    for (const q of row) if (Math.abs(q.x - p.x) < pitchX) p.x = q.x + pitchX
    result[id] = p
    occupied.push(p)
  }
  return result
}
