import { button, expect, node, test } from './fixture'
import { example } from '../src/seed'
import type { Edge, Workspace } from '../src/model'

// Same positions and topology as the reported eight-card traversal graph.
function traversal(): Workspace {
  const coords = [
    [0, 0],
    [0, 264],
    [396, 0],
    [396, 264],
    [792, 264],
    [396, 528],
    [792, 528],
    [1188, 0],
  ]
  const names = [
    '广度优先搜索（BFS）',
    '深度优先搜索（DFS）',
    'BFS 与 DFS 的时间复杂度',
    '连通分量',
    '强连通分量',
    'Tarjan 算法',
    '缩点',
    'Kosaraju 算法',
  ]
  const concepts = names.map((title, i) => ({
    ...example.global_concepts[0],
    id: 'n' + i,
    title,
    summary: i === 2 ? '$O(|V|+|E|)$' : title,
    analogies: [],
    source_canvas_ids: ['demo'],
  }))
  const link = (
    from: number,
    to: number,
    label: string,
    relation_type: Edge['relation_type'] = 'prerequisite',
  ): Edge => ({
    id: 'e' + from + to,
    source: 'n' + from,
    target: 'n' + to,
    label,
    relation_type,
  })
  const edges = [
    link(0, 2, '共享界'),
    link(0, 1, '遍历对比', 'contrast'),
    link(1, 2, '共享界'),
    link(1, 3, '求解手段'),
    link(3, 4, '衍生变体', 'evolution'),
    link(1, 5, '遍历框架'),
    link(5, 4, '求解手段'),
    link(5, 7, '同题对比', 'contrast'),
    link(5, 6, '支撑'),
  ]
  return {
    canvases: [
      {
        ...example.canvases[0],
        canvas_id: 'demo',
        title: '图遍历',
        edge_ids: edges.map((e) => e.id),
        node_refs: concepts.map(({ id }, i) => ({
          concept_id: id,
          x: coords[i][0],
          y: coords[i][1],
          status: 'draft',
        })),
      },
    ],
    global_concepts: concepts,
    global_edges: edges,
    brain_positions: {},
  }
}

test.use({ viewport: { width: 1864, height: 995 } })

test('选中 BFS、调整抽屉和连续输入时保留所有连线与关联标签', async ({ page }) => {
  const workspace = traversal()
  await page.request.put('/api/workspace', { data: { workspace, revision: null }, failOnStatusCode: true })
  await page.addInitScript(() => localStorage.setItem('mindcanvas.drawerWidth', '640'))
  await page.goto('/')
  const paths = page.locator('.react-flow__edge-path')
  await expect(paths).toHaveCount(9)
  // A final count alone misses React Flow dropping the paths between renders.
  const observer = await page.evaluateHandle(() => {
    const counts = new Set<number>()
    const measure = () => counts.add(document.querySelectorAll('.react-flow__edge-path').length)
    const observer = new MutationObserver(measure)
    observer.observe(document.querySelector('.react-flow__edges')!, { childList: true, subtree: true })
    measure()
    return () => {
      observer.disconnect()
      return [...counts]
    }
  })
  await node(page, 'n0').click()
  await expect(page.locator('.edge-label.related')).toHaveText(['共享界', '遍历对比'])
  await expect(page.locator('.react-flow__edge.animated')).toHaveCount(2)
  await button(page, '讨论').click()
  await page.getByLabel('对话输入').pressSequentially('BFS & DFS')
  await page.getByRole('separator', { name: '调整侧栏宽度' }).press('Home')
  await page.getByRole('separator', { name: '调整侧栏宽度' }).press('End')
  await button(page, '节点详情').click()
  await expect(paths).toHaveCount(9)
  await expect(page.locator('.edge-label.related')).toHaveText(['共享界', '遍历对比'])
  const bfs = node(page, 'n0')
  const original = await bfs.evaluate((el) => el.style.transform)
  const box = (await bfs.boundingBox())!
  await page.mouse.move(box.x + 30, box.y + 30)
  await page.mouse.down()
  await page.mouse.move(box.x + 64, box.y + 46, { steps: 8 })
  await page.mouse.up()
  await expect.poll(() => bfs.evaluate((el) => el.style.transform)).not.toBe(original)
  const zoom = page.locator('.zoom-number')
  const before = await zoom.innerText()
  await button(page, '缩小').click()
  await expect(zoom).not.toHaveText(before)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.drawer-grip')).toBeHidden()
  await page.setViewportSize({ width: 1864, height: 995 })
  await expect(page.locator('.edge-label.related')).toHaveText(['共享界', '遍历对比'])
  const highlighted = page.locator('.react-flow__edge.animated .react-flow__edge-path')
  await expect(highlighted).toHaveCount(2)
  expect(
    await highlighted.evaluateAll((paths) =>
      paths.every(
        (path) => (path as SVGPathElement).getTotalLength() > 0 && getComputedStyle(path).opacity === '1',
      ),
    ),
  ).toBe(true)
  expect(await observer.evaluate((stop) => stop())).toEqual([9])
})
