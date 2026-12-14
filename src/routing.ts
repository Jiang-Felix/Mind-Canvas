import { getSmoothStepPath, Position, type XYPosition } from '@xyflow/react'
import { cardSize } from './layout'
import type { Edge } from './model'

export type EdgeRoute = XYPosition & {
  path: string
  sourceHandle: Position
  targetHandle: Position
}

// Legacy exports store a whole sentence on each prerequisite. Keep it for
// the tooltip and the inspector, and only abbreviate the chip.
export function shortLabel(label: string) {
  const text = label.trim()
  if (/^\p{Script=Han}{2,4}$/u.test(text)) return text
  if (/变形|变体|派生|衍生/.test(text)) return '衍生变体'
  if (/拆分基础/.test(text)) return '拆分'
  if (/复杂度/.test(text)) return '分析'
  const actions = [
    '决定',
    '约束',
    '优化',
    '取模',
    '回溯',
    '计数',
    '允许',
    '保证',
    '应用',
    '标记',
    '初始化',
    '定义',
    '限制',
    '依赖',
    '提供',
    '推导',
    '实现',
    '构建',
    '影响',
    '支持',
    '扩展',
    '共享',
    '复用',
  ]
  return actions.find((action) => text.includes(action)) ?? '前置基础'
}

type Port = { side: Position; order: number; delta: number; slot: number; count: number }
type Segment = { x: number; low: number; high: number }

// Work in local axes: u goes along the edge, v across it. The same lane
// allocation and obstacle checks then work in the transposed mobile view.
export function routeEdges(
  edges: Edge[],
  positions: Record<string, XYPosition>,
  size: { width: number; height: number } = cardSize,
) {
  const groups = new Map<string, Port[]>()
  function port(id: string, side: Position, order: number) {
    const key = id + ':' + side
    const p: Port = { side, order, delta: 0, slot: 0, count: 1 }
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p)
    return p
  }
  const links = edges.map(({ id, source, target }) => {
    const a = positions[source],
      b = positions[target]
    const vertical = Math.abs(a.x - b.x) < size.width && Math.abs(a.y - b.y) >= size.height
    const sign = (vertical ? b.y > a.y : b.x > a.x) ? 1 : -1
    const [first, last] = vertical ? [Position.Bottom, Position.Top] : [Position.Right, Position.Left]
    const from = port(source, sign > 0 ? first : last, vertical ? b.x : b.y)
    const to = port(target, sign > 0 ? last : first, vertical ? a.x : a.y)
    return { id, source, target, vertical, sign, from, to }
  })
  for (const ports of groups.values()) {
    ports.sort((a, b) => a.order - b.order)
    const spacing = Math.min(22, 108 / Math.max(1, ports.length - 1))
    ports.forEach((p, i) => {
      p.count = ports.length
      p.slot = i - (ports.length - 1) / 2
      p.delta = p.slot * spacing
    })
  }

  const routes = new Map<string, EdgeRoute>()
  const lanes: Segment[][] = [[], []]
  const cards = Object.entries(positions)
  for (const { id, source, target, vertical, sign, from, to } of links) {
    const along = (vertical ? size.height : size.width) / 2,
      across = (vertical ? size.width : size.height) / 2
    const u = (p: XYPosition) => sign * ((vertical ? p.y : p.x) + along)
    const v = (p: XYPosition) => (vertical ? p.x : p.y) + across
    const point = (u: number, v: number) => (vertical ? { x: v, y: sign * u } : { x: sign * u, y: v })
    const start = u(positions[source]) + along,
      end = u(positions[target]) - along
    const a = v(positions[source]) + from.delta,
      b = v(positions[target]) + to.delta
    const sourcePoint = point(start, a),
      targetPoint = point(end, b)
    const gap = end - start
    const dir = Math.sign(b - a)
    const slot = from.count >= to.count ? -from.slot : to.slot
    const preferred =
      start + gap * 0.5 + dir * slot * Math.min(14, (gap * 0.62) / Math.max(from.count, to.count))
    const used = lanes[Number(vertical)]
    const low = Math.min(a, b),
      high = Math.max(a, b)
    const obstacles = cards
      .filter(
        ([key, p]) => key !== source && key !== target && u(p) + along > start + 1 && u(p) - along < end - 1,
      )
      .map(([, p]) => ({ u: u(p), v: v(p) }))
    // Try nearby channels before sharing any vertical run. Only a card
    // spanning an actual segment blocks it, not the whole bounding box.
    const clear = (x: number) =>
      obstacles.every((p) =>
        p.u + along + 10 < x
          ? Math.abs(a - p.v) > across + 10
          : p.u - along - 10 > x
            ? Math.abs(b - p.v) > across + 10
            : p.v + across + 10 < low || p.v - across - 10 > high,
      )
    let lane: number | undefined
    for (let i = 0; i <= Math.min(90, Math.ceil(gap / 6)); i++) {
      const x = preferred + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 12
      if (x < start + 20 || x > end - 20 || !clear(x)) continue
      lane ??= x
      const worldX = sign * x
      if (!used.some((s) => Math.abs(s.x - worldX) < 10 && s.high >= low - 1 && s.low <= high + 1)) {
        lane = x
        break
      }
    }
    let path: string
    let label: XYPosition
    if (lane == null && gap > 150 && obstacles.length) {
      // A long edge crosses an occupied rank. Make an extra pair of bends
      // through a free row instead of drawing through the intervening card.
      const shift = (port: Port) => dir * Math.max(-24, Math.min(24, port.slot * 8))
      const first = start + 48 - shift(from)
      const last = end - 72 + shift(to)
      const options = obstacles.flatMap((p) => [p.v - across - 30, p.v + across + 30])
      const free = options.filter((y) => obstacles.every((p) => Math.abs(p.v - y) >= across + 16))
      const cost = (y: number) => Math.abs(y - (a + b) / 2) + (y < low || y > high ? 220 : 0)
      const y = free.sort((x, y) => cost(x) - cost(y))[0]
      const mid = point((first + last) / 2, y)
      const half = (s: XYPosition, t: XYPosition, x: number) =>
        getSmoothStepPath({
          sourceX: s.x,
          sourceY: s.y,
          targetX: t.x,
          targetY: t.y,
          sourcePosition: from.side,
          targetPosition: to.side,
          borderRadius: 12,
          centerX: point(x, y).x,
          centerY: point(x, y).y,
          offset: 10,
        })[0]
      path = half(sourcePoint, mid, first) + half(mid, targetPoint, last).replace(/^M[^L]+/, '')
      used.push(
        { x: sign * first, low: Math.min(a, y), high: Math.max(a, y) },
        { x: sign * last, low: Math.min(b, y), high: Math.max(b, y) },
      )
      label = end - last >= 66 ? point(end - 42, b) : mid
    } else {
      lane ??= start + gap / 2
      const center = point(lane, (a + b) / 2)
      path = getSmoothStepPath({
        sourceX: sourcePoint.x,
        sourceY: sourcePoint.y,
        targetX: targetPoint.x,
        targetY: targetPoint.y,
        sourcePosition: from.side,
        targetPosition: to.side,
        borderRadius: 12,
        centerX: center.x,
        centerY: center.y,
        offset: Math.min(12, Math.max(0, gap / 4)),
      })[0]
      used.push({ x: sign * lane, low, high })
      label = center
      if (from.count > 2 && end - lane >= 68) label = point(end - 42, b)
      else if (to.count > 2 && lane - start >= 68) label = point(start + 42, a)
      // The lower card's action bar occupies the last 60px of a short gap.
      if (vertical && Math.abs(a - b) < 24 && gap >= 100 && gap < 158) {
        label = point(sign > 0 ? end - 78 : start + 78, sign > 0 ? a : b)
      }
    }
    routes.set(id, { sourceHandle: from.side, targetHandle: to.side, path, ...label })
  }
  return routes
}
