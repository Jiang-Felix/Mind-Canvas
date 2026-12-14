import { button, expect, node, saved, test, type Page } from './fixture'
import type { Workspace } from '../src/model'
import { example } from '../src/seed'

const cacheText = 'KV Cache 机制：请求结束后可以分块回收闲置缓存。'
const attentionText = '自注意力机制：注意力分数受输入上下文影响。'
// The API fills in optional chat fields when loading a legacy workspace.
const initial: Workspace = {
  ...example,
  canvases: example.canvases.map((c) => ({ chat_messages: [], ...c })),
  global_concepts: example.global_concepts.map((c) => ({ source_chat_ref: null, ...c })),
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(node(page, 'kv')).toBeVisible()
})

async function append(page: Page, text: string, count: number) {
  await button(page, '导入资料').click()
  const dialog = page.getByRole('dialog')
  await expect(button(page, '追加到当前画布')).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.locator('.import-target')).toContainText('大模型推理优化')
  await expect(dialog.locator('.import-target')).toContainText(count + ' 个概念')
  await expect(dialog.getByPlaceholder('留空时自动命名')).toBeHidden()
  await dialog.locator('textarea').fill(text)
  const pending = page.waitForResponse('**/api/agents/decompose')
  await button(page, '拆解并追加').click()
  const response = await pending
  expect(response.ok()).toBe(true)
  const body = response.request().postDataJSON()
  expect(body).toMatchObject({ mode: 'append', source_type: 'document', text })
  expect(body.existing_graph.nodes).toHaveLength(count)
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.import-toast')).toContainText(
    /已新增\s*2\s*个概念、复用\s*1\s*个概念、建立\s*2\s*条关联/,
  )
  return body.existing_graph
}

async function persisted(page: Page, count: number): Promise<Workspace> {
  await saved(page, (ws) => ws.canvases[0].node_refs.length === count)
  const response = await page.request.get('/api/workspace', { failOnStatusCode: true })
  return (await response.json()).workspace
}

function verifyPlacement(before: Workspace, after: Workspace) {
  const old = before.canvases[0]
  const current = after.canvases[0]
  expect(after.canvases).toHaveLength(before.canvases.length)
  expect(current.canvas_id).toBe(old.canvas_id)
  expect(current.title).toBe(old.title)
  expect(current.node_refs).toEqual(expect.arrayContaining(old.node_refs))
  expect(current.edge_ids).toEqual(expect.arrayContaining(old.edge_ids))
  expect(current.edge_ids).toHaveLength(old.edge_ids.length + 2)
  const added = current.node_refs.filter((ref) => !old.node_refs.some((r) => r.concept_id === ref.concept_id))
  expect(added).toHaveLength(2)
  expect(added.every((ref) => ref.status === 'draft')).toBe(true)
  const right = Math.max(...old.node_refs.map((ref) => ref.x)) + 252
  expect(Math.min(...added.map((ref) => ref.x))).toBe(right + 320)
  return added
}

test('追加只发送当前画布的轻量上下文，复用旧卡并保存草稿、关系和补充笔记', async ({ page }) => {
  const context = await append(page, cacheText, 5)
  const seed = initial.canvases[0]
  expect(context.nodes.map((n: { id: string }) => n.id).sort()).toEqual(
    seed.node_refs.map((n) => n.concept_id).sort(),
  )
  expect(context.edges).toHaveLength(seed.edge_ids.length)
  for (const item of context.nodes) {
    expect(Object.keys(item).sort()).toEqual(['id', 'summary', 'title'])
  }
  for (const edge of context.edges) {
    expect(edge).not.toHaveProperty('comparison_note')
    expect(edge).toMatchObject({
      source: expect.any(String),
      target: expect.any(String),
      relation_type: expect.any(String),
    })
  }
  await expect(node(page, 'kv').locator('.concept.reused')).toBeVisible()
  await expect(page.locator('.concept.draft .new-badge')).toHaveCount(2)
  await expect(page.locator('.react-flow__edge.imported')).toHaveCount(2)
  await expect(button(page, '一键自动排版')).toBeVisible()
  await expect(button(page, '撤销本次导入')).toBeVisible()
  const after = await persisted(page, 7)
  const added = verifyPlacement(initial, after)
  expect(after.canvases[1]).toEqual(initial.canvases[1])
  const original = initial.global_concepts.find((n) => n.id === 'kv')!
  const kv = after.global_concepts.find((n) => n.id === 'kv')!
  expect(kv.notes).toContain('分块回收闲置缓存')
  expect({ ...kv, notes: original.notes }).toEqual(original)
  expect(after.global_concepts.filter((n) => n.title === original.title)).toHaveLength(1)
  await button(page, 'Agent 协作日志').click()
  await expect(page.locator('.logs > details')).toContainText('剪枝')
  await expect(page.locator('.new-badge')).toHaveCount(0, { timeout: 7000 })
  await expect(page.locator('.concept.reused, .react-flow__edge.imported')).toHaveCount(0)
  await page.reload()
  for (const ref of added) await expect(node(page, ref.concept_id).locator('.concept.draft')).toBeVisible()
  await expect(page.locator('.new-badge, .import-toast')).toHaveCount(0)
  await node(page, 'kv').click()
  await expect(page.locator('.fold.notes')).toContainText('分块回收闲置缓存')
})

test('连续追加基于最新画布，单步撤销和重做完整恢复每批节点、连线、坐标与笔记', async ({ page }) => {
  await append(page, cacheText, 5)
  const first = await persisted(page, 7)
  const context = await append(page, attentionText, 7)
  expect(context.edges).toHaveLength(first.canvases[0].edge_ids.length)
  const second = await persisted(page, 9)
  verifyPlacement(first, second)
  expect(second.global_concepts.find((n) => n.id === 'attention')!.notes).toContain('注意力分数')
  await button(page, '撤销本次导入').click()
  expect(await persisted(page, 7)).toEqual(first)
  await page.keyboard.press('Control+y')
  expect(await persisted(page, 9)).toEqual(second)
  await page.keyboard.press('Control+z')
  expect(await persisted(page, 7)).toEqual(first)
  await page.keyboard.press('Control+z')
  expect(await persisted(page, 5)).toEqual(initial)
})

test('追加后可显式自动排版，保留新增关系和复用笔记', async ({ page }) => {
  await append(page, cacheText, 5)
  const before = await persisted(page, 7)
  await button(page, '一键自动排版').click()
  await saved(page, (ws) =>
    ws.canvases[0].node_refs.some((n) => {
      const previous = before.canvases[0].node_refs.find((r) => r.concept_id === n.concept_id)
      return !!previous && (n.x !== previous.x || n.y !== previous.y)
    }),
  )
  const after = await persisted(page, 7)
  expect(after.global_edges).toEqual(before.global_edges)
  expect(after.global_concepts).toEqual(before.global_concepts)
})

test('切换导入方式保留文本，可不拆解直接创建空白画布，空画布默认新建', async ({ page }) => {
  let calls = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/api/agents/decompose')) calls++
  })
  await button(page, '导入资料').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill(cacheText)
  await button(page, '新建画布').click()
  await expect(dialog.locator('textarea')).toHaveValue(cacheText)
  await dialog.getByPlaceholder('留空时自动命名').fill('自由探索')
  await dialog.getByText(/创建空白画布，从对话开始探索/).click()
  await expect(dialog).toHaveCount(0)
  await saved(page, (ws) => ws.canvases.length === 3 && ws.canvases[2].node_refs.length === 0)
  await expect(page.locator('.concept')).toHaveCount(0)
  expect(calls).toBe(0)
  await button(page, '导入资料').first().click()
  await expect(button(page, '新建画布')).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.getByPlaceholder('留空时自动命名')).toBeVisible()
  await expect(button(page, '拆解并建图')).toBeDisabled()
})

test('只复用概念时保留笔记，重复的补充不会占用历史或误撤销', async ({ page }) => {
  const note = '相同前缀下，旧键值可用于后续推理。'
  await page.route('**/api/agents/decompose', (route) =>
    route.fulfill({
      json: {
        title: '补充笔记',
        nodes: [],
        edges: [],
        reused_nodes: [{ id: 'kv', supplementary_note: note }],
        stats: { added_nodes: 0, added_edges: 0, reused_nodes: 1, pruned_edges: 0 },
        trace: {
          agent_name: '拆解建图',
          mode: 'local',
          latency_ms: 1,
          input_summary: '补充笔记',
          reasoning_summary: '复用 1 个概念。',
        },
      },
    }),
  )
  for (let i = 0; i < 2; i++) {
    await button(page, '导入资料').click()
    await page.getByRole('dialog').locator('textarea').fill(note)
    await button(page, '拆解并追加').click()
    await expect(page.locator('.import-toast')).toContainText('已新增 0 个概念、复用 1 个概念、建立 0 条关联')
    await expect(node(page, 'kv').locator('.concept.reused')).toBeVisible()
    await expect(page.locator('.new-badge')).toHaveCount(0)
    await expect(button(page, '沉淀入大脑').locator('.sync-count')).toHaveText('2')
    await saved(page, (ws) => ws.global_concepts.find((n) => n.id === 'kv')?.notes === note)
    if (i === 0) await expect(button(page, '撤销本次导入')).toBeEnabled()
    else await expect(button(page, '撤销本次导入')).toBeDisabled()
  }
  await page.keyboard.press('Control+z')
  await saved(page, (ws) => ws.global_concepts.find((n) => n.id === 'kv')?.notes === '')
  await expect(button(page, '撤销 (Ctrl+Z)')).toBeDisabled()
})

test('知识大脑导入默认新建，过期服务返回整图时保留资料和原画布', async ({ page }) => {
  await button(page, '知识大脑').click()
  await button(page, '导入资料').click()
  await expect(button(page, '追加到当前画布')).toBeDisabled()
  await expect(button(page, '新建画布')).toHaveAttribute('aria-pressed', 'true')
  await button(page, '取消').click()
  await button(page, '当前画布').click()
  await page.route('**/api/agents/decompose', (route) =>
    route.fulfill({ json: { title: '旧版结果', nodes: [], edges: [], trace: { mode: 'local' } } }),
  )
  await button(page, '导入资料').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill(cacheText)
  await button(page, '拆解并追加').click()
  await expect(dialog.getByRole('alert')).toContainText('服务未返回增量建图结果')
  await expect(dialog.locator('textarea')).toHaveValue(cacheText)
  await button(page, '取消').click()
  await expect(page.locator('.concept')).toHaveCount(5)
  await expect(button(page, '撤销 (Ctrl+Z)')).toBeDisabled()
})
