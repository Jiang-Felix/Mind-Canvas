import { expect, it } from 'vitest'
import { routeEdges, shortLabel } from './routing'
import type { Edge } from './model'

const edge = (source: string, target: string): Edge => ({
  id: source + '-' + target,
  source,
  target,
  relation_type: 'prerequisite',
  label: '衍生变体',
})

it('uses distinct ordered ports for seven incoming and outgoing edges', () => {
  const ids = Array.from({ length: 7 }, (_, i) => String(i))
  const positions = {
    root: { x: 0, y: 3 * 264 },
    ...Object.fromEntries(ids.map((id, i) => [id, { x: 396, y: i * 264 }])),
  }
  const paths = [
    ...routeEdges(
      ids.map((id) => edge('root', id)),
      positions,
    ).values(),
  ]
  expect(paths).toHaveLength(7)
  const starts = paths.map((r) => Number(r.path.match(/^M252 ([-.\d]+)/)?.[1]))
  expect(starts).toEqual([...new Set(starts)].sort((x, y) => x - y))
  expect(paths.filter((r) => r.path.includes('Q'))).toHaveLength(6)
  for (const r of paths) expect(r.path).not.toMatch(/C|NaN/)
  const incoming = [
    ...routeEdges(
      ids.map((id) => edge(id, 'root')),
      positions,
    ).values(),
  ]
  expect(incoming.map((r) => Number(r.path.match(/L252 ([-.\d]+)$/)?.[1]))).toEqual(starts)
})

it('turns around intervening cards on horizontal and vertical paths', () => {
  const edges = [edge('a', 'c')]
  const [row] = routeEdges(edges, { a: { x: 0, y: 0 }, b: { x: 396, y: 0 }, c: { x: 792, y: 0 } }).values()
  expect(row.path.match(/Q/g)).toHaveLength(4)
  expect(row.path.match(/M/g)).toHaveLength(1)
  expect(row.path).toMatch(/,(-30|184)L/)
  const [column] = routeEdges(edges, { a: { x: 0, y: 0 }, b: { x: 0, y: 396 }, c: { x: 0, y: 792 } }).values()
  expect(column.path.match(/Q/g)).toHaveLength(4)
  expect(column.sourceHandle).toBe('bottom')
  expect(column.targetHandle).toBe('top')
  expect(column.path).not.toContain('NaN')
})

it('separates opposing diagonal edges into distinct world-coordinate lanes', () => {
  const routes = routeEdges([edge('a', 'b'), edge('b', 'a')], {
    a: { x: 0, y: 0 },
    b: { x: 396, y: 264 },
  })
  const forward = routes.get('a-b')!
  const backward = routes.get('b-a')!
  expect(Math.abs(forward.x - backward.x)).toBeGreaterThanOrEqual(10)
})

it('preserves short labels and extracts the action from older descriptions', () => {
  expect(shortLabel('约束')).toBe('约束')
  expect(shortLabel('状态定义决定转移方式')).toBe('决定')
  expect(shortLabel('01 背包可变形为恰好装满')).toBe('衍生变体')
  expect(shortLabel('01 背包基础上增加决策标记回溯')).toBe('回溯')
  expect(shortLabel('')).toBe('前置基础')
})
