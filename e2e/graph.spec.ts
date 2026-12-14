import { button, expect, node, saved, test } from './fixture'
import { example } from '../src/seed'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(node(page, 'kv')).toBeVisible()
})

test('选中卡片仅高亮相邻的圆角折线，取消后恢复全部节点', async ({ page }) => {
  await node(page, 'ar').click()
  const edge = page.locator('.react-flow__edge[data-id="ar-kv"]')
  await expect(edge).toHaveClass(/animated/)
  await expect(edge.locator('.react-flow__edge-path')).toHaveAttribute('d', /Q/)
  await expect(edge.locator('.react-flow__edge-path')).toHaveCSS('stroke-dasharray', '7px, 5px')
  await expect(page.locator('.react-flow__edge.animated')).toHaveCount(1)
  await expect(page.locator('.edge-label.related')).toHaveText('重复计算')
  await expect(node(page, 'kv')).toHaveCSS('opacity', '1')
  await expect(node(page, 'gqa')).toHaveCSS('opacity', '0.4')
  await page.locator('.react-flow__pane').click({ position: { x: 155, y: 108 } })
  await expect(page.locator('.react-flow__edge.animated')).toHaveCount(0)
  await expect(node(page, 'gqa')).toHaveCSS('opacity', '1')
  await expect(page.locator('.edge-label.prerequisite')).toHaveCount(4)
})

test('草稿和已同步卡片状态区分，小地图可以折叠并重新展开', async ({ page }) => {
  await expect(node(page, 'mqa').locator('.concept')).toHaveCSS('border-top-style', 'dashed')
  await expect(node(page, 'kv').locator('.concept')).toHaveCSS('border-top-style', 'solid')
  await expect(node(page, 'gqa').locator('.card-bottom')).not.toContainText('未学习')
  await expect(node(page, 'kv').locator('.card-copy')).toHaveCSS('-webkit-line-clamp', '3')
  await expect(page.locator('.dock')).toContainText('拖入类比')
  await expect(page.locator('.dock')).toContainText('拖入自测')
  await expect(page.locator('.react-flow__attribution')).toHaveCount(0)
  await button(page, '折叠小地图').click()
  await expect(page.locator('.react-flow__minimap')).toHaveCount(0)
  await button(page, '展开小地图').click()
  await expect(page.locator('.react-flow__minimap')).toBeVisible()
})

test('大图自动排版后完整入屏，选中七条出边的概念后分别显示关系', async ({ page }) => {
  const concepts = Array.from({ length: 16 }, (_, i) => ({
    ...example.global_concepts[0],
    id: 'n' + i,
    title: i ? '拓展 ' + i : '基础',
    source_canvas_ids: ['demo'],
  }))
  const edges = concepts.slice(1).map(({ id }, i) => ({
    ...example.global_edges[0],
    id: 'e' + i,
    source: i < 7 ? 'n0' : 'n' + (i - 6),
    target: id,
    label: '基础概念衍生出的应用',
  }))
  const canvas = {
    ...example.canvases[0],
    canvas_id: 'demo',
    edge_ids: edges.map((e) => e.id),
    node_refs: concepts.map(({ id }, i) => ({ concept_id: id, x: 0, y: i * 300, status: 'synced' as const })),
  }
  const workspace = {
    global_concepts: concepts,
    global_edges: edges,
    canvases: [canvas],
    brain_positions: {},
  }
  const response = await page.request.put('/api/workspace', { data: { workspace, revision: null } })
  expect(response.ok()).toBe(true)
  await page.reload()
  await expect(node(page, 'n0')).toBeVisible()
  await button(page, '自动排版').click()
  await expect
    .poll(() =>
      page.locator('.react-flow__node').evaluateAll((cards) => {
        const area = document.querySelector('.board')!.getBoundingClientRect()
        return cards.filter((card) => {
          const box = card.getBoundingClientRect()
          return (
            box.left > area.left &&
            box.right < area.right &&
            box.top > area.top &&
            box.bottom < area.bottom &&
            box.width > 60 &&
            box.width <= 252
          )
        }).length
      }),
    )
    .toBe(16)
  await node(page, 'n0').click()
  await expect(page.locator('.react-flow__edge.animated')).toHaveCount(7)
  await expect(page.locator('.edge-label.related')).toHaveCount(7)
  await expect(page.locator('.edge-label.related').first()).toHaveText('衍生变体')
  await expect(page.locator('.edge-label.related').first()).toHaveAttribute('title', edges[0].label)
})

test('摘要渲染数学、行内代码和历史公式，编辑保存保留原文', async ({ page }) => {
  const source = '复杂度 $O(nV)$。用 `dp[j]` 表示状态，转移 dp[j+w_i] = max(dp[j+w_i], dp[j]+v_i)。模数 1e9。'
  await button(page, '编辑概念').click()
  await page.getByRole('textbox', { name: '核心定义' }).fill(source)
  await button(page, '保存').click()
  for (const box of [node(page, 'kv').locator('.card-copy'), page.locator('.overview')]) {
    await expect(box.locator('.katex')).toHaveCount(3)
    await expect(box.locator('code')).toHaveText('dp[j]')
    await expect(box.locator('.katex-error')).toHaveCount(0)
    await expect(box.locator('.katex .katex-html').first()).toBeVisible()
  }
  await saved(page, (ws) => ws.global_concepts.some((c) => c.id === 'kv' && c.summary === source))
  await page.locator('.question-copy').first().dblclick()
  await page
    .getByRole('dialog')
    .getByRole('textbox', { name: '追问' })
    .fill('为什么 `dp[j]` 的空间开销是 $O(V)$？')
  await button(page, '保存').click()
  await expect(page.locator('.question-copy .katex')).toHaveCount(1)
  await expect(page.locator('.question-copy code')).toHaveText('dp[j]')
})

test('右键上下文菜单、中键平移、空格抓手与键盘快捷键协同工作', async ({ page }) => {
  // 右键卡片唤出上下文菜单，直接切换掌握度
  await node(page, 'kv').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '上下文菜单' })
  await expect(menu).toBeVisible()
  await menu.getByRole('button', { name: '薄弱' }).click()
  await expect(menu).toHaveCount(0)
  await expect(node(page, 'kv').locator('.mastery')).toHaveClass(/weak/)

  // 数字键 4 快速切为已掌握，右键空白处唤出画布菜单
  await page.keyboard.press('4')
  await expect(node(page, 'kv').locator('.mastery')).toHaveClass(/mastered/)
  await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 160, y: 120 } })
  await expect(menu).toBeVisible()
  await expect(menu).toContainText('手动新建概念')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  // 按住空格临时进入抓手平移态，松开后恢复原工具
  await page.keyboard.press('s')
  await expect(button(page, '框选 (S)')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.down('Space')
  await expect(page.locator('.board')).toHaveClass(/space-pan/)
  await expect(button(page, '平移 (H)')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.up('Space')
  await expect(page.locator('.board')).not.toHaveClass(/space-pan/)
  await expect(button(page, '框选 (S)')).toHaveAttribute('aria-pressed', 'true')

  // 中键拖动在框选模式下也能平移画布
  const viewport = page.locator('.react-flow__viewport')
  const before = await viewport.evaluate((el) => el.style.transform)
  await page.mouse.move(320, 320)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(440, 390, { steps: 8 })
  await page.mouse.up({ button: 'middle' })
  await expect.poll(() => viewport.evaluate((el) => el.style.transform)).not.toBe(before)

  // M 折叠小地图、] 收起并展开侧栏、Ctrl+A 全选、? 打开快捷键速查
  await page.keyboard.press('m')
  await expect(page.locator('.react-flow__minimap')).toHaveCount(0)
  await page.keyboard.press('m')
  await expect(page.locator('.react-flow__minimap')).toBeVisible()
  await page.keyboard.press(']')
  await expect(page.locator('.inspector')).toHaveCount(0)
  await page.keyboard.press(']')
  await expect(page.locator('.inspector')).toBeVisible()
  await page.keyboard.press('Control+a')
  await expect(page.locator('.concept.selected')).toHaveCount(5)
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog')).toContainText('鼠标交互')
  await expect(page.getByRole('dialog')).toContainText('键盘快捷键')
})
