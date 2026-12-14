import { describe, expect, it } from 'vitest'
import { layout } from './layout'
import type { Edge } from './model'

function link(source: string, target: string): Edge {
  return { id: source + '-' + target, source, target, label: '应用', relation_type: 'prerequisite' }
}

describe('balanced Dagre layout', () => {
  it('keeps all ranks of a dense 16-concept DAG within four rows without reversing prerequisites', () => {
    const ids = Array.from({ length: 16 }, (_, i) => String(i))
    const adjacency = [
      [1],
      [2, 3],
      [8, 9],
      [6, 7],
      [6],
      [7],
      [8, 9, 10, 11, 13, 14, 15],
      [8, 9, 13, 14, 15],
      [],
      [],
      [12],
    ]
    const edges = adjacency.flatMap((targets, i) => targets.map((j) => link(ids[i], ids[j])))
    const positions = layout(ids, edges)
    expect(positions).toEqual(layout(ids, edges))
    const points = Object.values(positions)
    expect(points).toHaveLength(16)
    for (const p of points) {
      expect(points.filter((q) => q.x === p.x).length).toBeLessThanOrEqual(4)
      for (const q of points) {
        if (p === q) continue
        expect(Math.abs(p.x - q.x) >= 252 + 120 || Math.abs(p.y - q.y) >= 154 + 100).toBe(true)
      }
    }
    for (const edge of edges) expect(positions[edge.target].x).toBeGreaterThan(positions[edge.source].x)
  })
  it('packs isolated nodes into rows and retains manually added cycles', () => {
    const ids = Array.from({ length: 21 }, (_, i) => String(i))
    const pos = layout(ids, [link('0', '1'), link('1', '2'), link('2', '0')])
    const points = Object.values(pos)
    expect(new Set(points.map((p) => p.x + ',' + p.y)).size).toBe(ids.length)
    expect(Math.max(...points.map((p) => p.y))).toBeLessThan(6 * 264)
  })
})
