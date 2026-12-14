import { button, expect, node, saved, test, type Page } from './fixture'
import type { Workspace } from '../src/model'

const starter = '什么是动态规划？用 01 背包举例。'
const chat = (page: Page) => page.locator('.chat-panel')
const answers = (page: Page) => page.locator('.chat-message.assistant[data-message-id]')
const input = (page: Page) => page.getByLabel('对话输入')

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(node(page, 'kv')).toBeVisible()
})

async function blank(page: Page) {
  await button(page, '导入资料').click()
  await button(page, '新建画布').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('留空时自动命名').fill('算法讨论')
  await dialog.getByText(/创建空白画布，从对话开始探索/).click()
  await expect(button(page, '探索对话')).toHaveAttribute('aria-pressed', 'true')
  await expect(chat(page).locator('.chat-starters button')).toHaveCount(3)
}

async function ask(page: Page, question = starter) {
  const count = await answers(page).count()
  const response = page.waitForResponse('**/api/agents/chat?stream=true')
  if (question === starter && !count) await button(page, starter).click()
  else {
    await input(page).fill(question)
    await input(page).press('Enter')
  }
  const request = await response
  expect(request.ok()).toBe(true)
  await expect(answers(page)).toHaveCount(count + 1)
  return request.request().postDataJSON()
}

async function state(page: Page): Promise<Workspace> {
  return (await (await page.request.get('/api/workspace', { failOnStatusCode: true })).json()).workspace
}

async function selectParagraph(page: Page, term: string, limit?: number) {
  const paragraph = answers(page).first().locator('.chat-body p').filter({ hasText: term }).first()
  await paragraph.scrollIntoViewIfNeeded()
  await paragraph.evaluate((p, end) => {
    const range = document.createRange()
    range.selectNodeContents(p)
    if (end) {
      const first = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()!
      range.setEnd(first, end)
    }
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  }, limit)
}

test('空画布开聊，划词提炼保留上下文，溯源、刷新、删除与撤销双向一致', async ({ page }) => {
  await blank(page)
  const payload = await ask(page)
  expect(payload).toEqual({
    canvas_id: expect.any(String),
    messages: [{ role: 'user', content: starter }],
    canvas_manifest: [],
    referenced_node_ids: [],
  })
  const answer = answers(page).first()
  await expect(answer.locator('.katex').first()).toBeVisible()
  await expect(answer.locator('code').first()).toHaveText('dp[j]')
  await selectParagraph(page, '动态规划', 3)
  await expect(button(page, '提炼为概念')).toHaveCount(0)
  await selectParagraph(page, '动态规划')
  const response = page.waitForResponse('**/api/agents/decompose')
  await button(page, '提炼为概念').click()
  expect((await response).request().postDataJSON()).toMatchObject({
    mode: 'append',
    source_type: 'chat_excerpt',
    text: expect.stringMatching(/^动态规划：把问题/),
    excerpt_context: expect.stringContaining('01 背包'),
    existing_graph: { nodes: [], edges: [] },
  })
  await expect(page.locator('.concept.draft')).toHaveCount(1)
  await saved(page, (w) => w.canvases.at(-1)?.chat_messages?.[1].crystallized_refs.length === 1)
  const ws = await state(page)
  const last = ws.canvases.at(-1)!
  const origin = last.chat_messages![1]
  const concept = ws.global_concepts.find((c) => c.id === last.node_refs[0].concept_id)!
  expect(concept.source_chat_ref).toMatchObject({
    canvas_id: payload.canvas_id,
    message_id: origin.id,
    excerpt: expect.stringContaining('重叠的子问题'),
  })
  expect(origin.crystallized_refs[0].node_id).toBe(concept.id)
  await page.reload()
  await button(page, '探索对话').click()
  const chip = button(page, '已入画布 · 动态规划')
  await chip.click()
  const card = node(page, concept.id)
  await expect(card.locator('.concept.selected.reused')).toBeVisible()
  await button(page, '节点详情').click()
  await button(page, '来自探索对话 · 查看原话').click()
  await expect(page.locator('.chat-highlight')).toHaveAttribute('data-message-id', origin.id)
  await page.keyboard.press('Delete')
  await expect(chip).toBeDisabled()
  await button(page, '撤销删除').click()
  await expect(chip).toBeEnabled()
})

test('整条回答提炼与笔记补充复用同一份对话，可指定目标或直接补充选中节点', async ({ page }) => {
  await blank(page)
  await ask(page)
  const response = page.waitForResponse('**/api/agents/decompose')
  await button(page, '提炼入画布').click()
  expect((await response).request().postDataJSON()).toMatchObject({
    source_type: 'chat_excerpt',
    mode: 'append',
    excerpt_context: starter,
    text: expect.stringContaining('逆序遍历容量'),
  })
  await expect(page.locator('.concept.draft')).toHaveCount(4)
  await expect(answers(page).locator('.chat-linked button')).toHaveCount(4)
  await button(page, '撤销本次导入').click()
  await expect(page.locator('.concept, .chat-linked')).toHaveCount(0)
  await expect(answers(page)).toHaveCount(1)
  await button(page, '重做 (Ctrl+Shift+Z)').click()
  await expect(answers(page).locator('.chat-linked button')).toHaveCount(4)
  await selectParagraph(page, '01 背包')
  await button(page, '补充到节点').click()
  await page.getByRole('group', { name: '选择补充节点' }).getByText('动态规划', { exact: true }).click()
  await expect(page.locator('.toast')).toContainText('已补充到「动态规划」的笔记')
  await button(page, '已入画布 · 动态规划').click()
  await selectParagraph(page, '一维状态转移')
  await button(page, '补充到节点').click()
  await expect(page.locator('.chat-targets')).toHaveCount(0)
  await saved(page, (w) =>
    w.global_concepts.some(
      (c) => c.title === '动态规划' && c.notes.includes('每件物品') && c.notes.includes('$w_i$'),
    ),
  )
  await expect(page.locator('.concept')).toHaveCount(4)
  await button(page, 'Agent 协作日志').click()
  await expect(page.locator('.logs > details')).toHaveCount(2)
  await expect(page.locator('.logs')).toContainText('伴随探索')
  await expect(page.locator('.logs')).toContainText('提炼入画布')
})

test('讨论、@ 引用与画布间历史隔离，首次对话撤销后刷新保持为空', async ({ page }) => {
  await node(page, 'kv').getByRole('button', { name: '讨论' }).click()
  await expect(input(page)).toBeFocused()
  await expect(button(page, '移除引用 KV Cache 机制')).toBeVisible()
  await input(page).fill('@自注意')
  await page.getByRole('option', { name: '自注意力机制' }).click()
  const payload = await ask(page, '这两个概念有什么关系？')
  expect(payload.referenced_node_ids).toEqual(['kv', 'attention'])
  expect(payload.canvas_manifest).toHaveLength(5)
  expect(payload.canvas_manifest[0]).toEqual({ id: 'ar', title: '自回归生成', summary: expect.any(String) })
  await saved(page, (w) => w.canvases[0].chat_messages?.length === 2)
  await button(page, '切换画布').click()
  await button(page, 'Transformer 基础').click()
  await expect(answers(page)).toHaveCount(0)
  await input(page).fill('另一张画布的草稿')
  await button(page, '切换画布').click()
  await button(page, '大模型推理优化').click()
  await expect(input(page)).toHaveValue('')
  await expect(answers(page)).toHaveCount(1)
  await button(page, '撤销 (Ctrl+Z)').click()
  await expect(answers(page)).toHaveCount(0)
  await saved(page, (w) => w.canvases[0].chat_messages?.length === 0)
  await page.reload()
  await button(page, '探索对话').click()
  await expect(answers(page)).toHaveCount(0)
})

test('批量提炼按时间顺序，仅发送勾选内容，并分别定位两条原话', async ({ page }) => {
  await blank(page)
  await ask(page, '什么是二分查找？')
  await ask(page, '什么是光合作用？')
  await button(page, '批量选入画布').click()
  await page.getByLabel('选择第 4 条消息').check()
  await page.getByLabel('选择第 2 条消息').check()
  await expect(page.locator('.chat-batch')).toContainText('已选 2 条')
  const response = page.waitForResponse('**/api/agents/decompose')
  await button(page, '合并提炼入画布').click()
  const { text, source_type, mode } = (await response).request().postDataJSON()
  expect([mode, source_type]).toEqual(['append', 'chat_excerpt'])
  expect(text).toMatch(/^助手：.*二分查找.+助手：.*光合作用/s)
  expect(text).not.toContain('用户：')
  await expect(page.locator('.chat-batch')).toHaveCount(0)
  await expect(answers(page).first().locator('.chat-linked')).toContainText('二分查找')
  await expect(answers(page).last().locator('.chat-linked')).toContainText('光合作用')
  await saved(page, (w) => w.canvases.at(-1)!.node_refs.length === 3)
  const w = await state(page)
  for (const [title, index] of [
    ['二分查找', 1],
    ['光合作用', 3],
  ] as const) {
    const c = w.global_concepts.find((c) => c.title === title)!
    expect(c.source_chat_ref?.message_id).toBe(w.canvases.at(-1)!.chat_messages![index].id)
  }
})

test('拖拽与键盘均限制抽屉宽度，窄画布不旋转，刷新保留宽度', async ({ page }) => {
  await page.setViewportSize({ width: 1160, height: 860 })
  const grip = page.getByRole('separator', { name: '调整侧栏宽度' })
  const bounds = (await grip.boundingBox())!
  await page.mouse.move(bounds.x + 4, bounds.y + 100)
  await page.mouse.down()
  await page.mouse.move(bounds.x - 345, bounds.y + 100, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('.inspector')).toHaveCSS('width', '640px')
  await expect(node(page, 'kv')).toHaveAttribute('style', /translate\(360px, 158px\)/)
  await page.reload()
  await expect(grip).toHaveAttribute('aria-valuenow', '640')
  await grip.press('Home')
  await expect(page.locator('.inspector')).toHaveCSS('width', '360px')
  await expect(page.locator('.tabs').evaluate((el) => el.scrollWidth <= el.clientWidth)).resolves.toBe(true)
})

test('流式回复中断后不保存半条对话，保留草稿和引用以便重试', async ({ page }) => {
  await node(page, 'kv').getByRole('button', { name: '讨论' }).click()
  const question = '这种缓存如何减少重复计算？'
  await page.route(
    '**/api/agents/chat?stream=true',
    (route) =>
      route.fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"delta":"部分回复"}\n\n',
      }),
    { times: 1 },
  )
  await input(page).fill(question)
  await button(page, '发送消息').click()
  await expect(page.locator('.toast')).toContainText('中断')
  await expect(chat(page).locator('.chat-message')).toHaveCount(0)
  await expect(input(page)).toHaveValue(question)
  await expect(button(page, '移除引用 KV Cache 机制')).toBeVisible()
  await expect(button(page, '撤销 (Ctrl+Z)')).toBeDisabled()
  await button(page, '发送消息').click()
  await saved(page, (w) => w.canvases[0].chat_messages?.length === 2)
  await expect(answers(page)).toHaveCount(1)
  await expect(answers(page)).not.toContainText('部分回复')
})

test('鼠标划词直接补充已有卡片，保存关联但不扩张画布', async ({ page }) => {
  await node(page, 'kv').getByRole('button', { name: '讨论' }).click()
  await ask(page, 'KV Cache 为什么能加速推理？')
  const fragment = answers(page).locator('.chat-body p').filter({ hasText: '缓存历史词元' }).first()
  await fragment.scrollIntoViewIfNeeded()
  const rect = await fragment.evaluate((p) => {
    const r = document.createRange()
    r.selectNodeContents(p)
    const first = r.getClientRects()[0]
    return { x: first.left + 1, y: first.top + first.height / 2 }
  })
  await page.mouse.move(rect.x, rect.y)
  await page.mouse.down()
  await page.mouse.move(rect.x + 195, rect.y, { steps: 10 })
  await page.mouse.up()
  const text = await page.evaluate(() => window.getSelection()?.toString().trim())
  expect(text?.length).toBeGreaterThanOrEqual(6)
  await button(page, '补充到节点').click()
  await expect(button(page, '已入画布 · KV Cache 机制')).toBeEnabled()
  await saved(page, (w) => w.global_concepts.find((c) => c.id === 'kv')?.notes === text)
  await expect(page.locator('.concept')).toHaveCount(5)
  await page.reload()
  await button(page, '探索对话').click()
  await expect(button(page, '已入画布 · KV Cache 机制')).toBeEnabled()
})

test('已入脑概念可从知识大脑回到来源画布的原话', async ({ page }) => {
  await blank(page)
  await ask(page, '什么是二分查找？')
  await button(page, '提炼入画布').click()
  await expect(page.locator('.concept.draft')).toHaveCount(1)
  const messageId = await answers(page).getAttribute('data-message-id')
  await button(page, '沉淀入大脑').click()
  await button(page, '确认入脑').click()
  await button(page, '切换画布').click()
  await button(page, 'Transformer 基础').click()
  await button(page, '知识大脑').click()
  await expect(button(page, '探索对话')).toBeDisabled()
  await page.locator('.react-flow__node').filter({ hasText: '二分查找' }).click()
  await button(page, '来自探索对话 · 查看原话').click()
  await expect(button(page, '切换画布')).toContainText('算法讨论')
  await expect(page.locator('.chat-highlight')).toHaveAttribute('data-message-id', messageId!)
})

test.describe('手机探索抽屉', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  test('单击讨论、从卡片提炼后再次打开抽屉，底部输入区可用', async ({ page }) => {
    await node(page, 'ar').tap()
    await button(page, '讨论').tap()
    await expect(button(page, '移除引用 自回归生成')).toBeVisible()
    await expect(page.getByRole('separator', { name: '调整侧栏宽度' })).toHaveCount(0)
    await button(page, '收起详情').tap()
    await blank(page)
    await ask(page, '什么是二分查找？')
    await button(page, '提炼入画布').tap()
    await expect(page.locator('.inspector')).toHaveCount(0)
    await expect(page.locator('.import-toast')).toBeVisible()
    await button(page, '打开详情').tap()
    await input(page).tap({ timeout: 3000 })
    await expect(input(page)).toBeFocused()
    await expect(page.locator('.tabs').evaluate((el) => el.scrollWidth <= el.clientWidth)).resolves.toBe(true)
    await button(page, '已入画布 · 二分查找').tap()
    await expect(page.locator('.inspector')).toHaveCount(0)
    await expect(page.locator('.concept.selected.reused')).toHaveCount(1)
  })
})

test('清空对话一并清除原话引用，保留概念并能撤销恢复', async ({ page }) => {
  await blank(page)
  const payload = await ask(page)
  await button(page, '提炼入画布').click()
  await saved(page, (w) => w.global_concepts.some((c) => c.source_chat_ref?.canvas_id === payload.canvas_id))
  const before = await state(page)
  const target = before.global_concepts.find((c) => c.source_chat_ref?.canvas_id === payload.canvas_id)!
  await button(page, '清空对话').click()
  await page.getByRole('dialog').getByRole('button', { name: '清空对话' }).click()
  await saved(
    page,
    (w) =>
      w.canvases.at(-1)?.chat_messages?.length === 0 &&
      w.global_concepts.find((c) => c.id === target.id)?.source_chat_ref === null,
  )
  await page.keyboard.press('Control+z')
  await saved(
    page,
    (w) =>
      w.canvases.at(-1)?.chat_messages?.length === 2 &&
      w.global_concepts.find((c) => c.id === target.id)?.source_chat_ref?.message_id ===
        target.source_chat_ref?.message_id,
  )
  await expect(answers(page)).toHaveCount(1)
})
