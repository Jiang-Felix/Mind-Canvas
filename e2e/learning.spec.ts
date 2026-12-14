import { button, expect, node, saved, test } from './fixture'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(node(page, 'kv')).toBeVisible()
})

test('导入材料、生成草稿、确认合并、复习与日志', async ({ page }) => {
  await button(page, '导入资料').click()
  await page.getByRole('dialog').getByText('新建画布', { exact: true }).click()
  await page.getByPlaceholder('留空时自动命名').fill('学习流程测试')
  await button(page, '填入示例').click()
  await button(page, '拆解并建图').click()
  await expect(page.locator('.concept.draft')).toHaveCount(3)
  await button(page, '沉淀入大脑').click()
  const proposal = page.getByRole('dialog')
  await expect(proposal).toContainText('合并')
  await expect(page.locator('.concept.draft')).toHaveCount(3)
  await button(page, '确认入脑').click()
  await expect(page.locator('.concept.draft')).toHaveCount(0)
  await expect(button(page, '已同步至大脑')).toBeDisabled()
  await expect(node(page, 'ar')).toBeVisible()
  await button(page, '规划复习路径').click()
  await expect(page.locator('.step')).toHaveCount(3)
  await page.locator('.step .check').first().click()
  await expect(page.locator('.step.checked')).toHaveCount(1)
  await button(page, 'Agent 协作日志').click()
  await expect(page.locator('.logs>details')).toHaveCount(3)
  await expect(page.locator('.logs')).toContainText('本地')
})

test('拖入类比智能体、修订与删除，追问后由学习者接受建议', async ({ page }) => {
  await button(page, '类比魔法棒').dragTo(node(page, 'kv'))
  await expect(page.locator('.analogy-paper')).toHaveCount(2)
  await page.locator('.analogy-paper p').first().dblclick()
  await page.getByRole('dialog').getByRole('textbox').first().fill('手工修订后的类比')
  await button(page, '保存').click()
  await expect(page.locator('.analogy-paper').first()).toContainText('手工修订')
  await page.locator('.analogy-paper .mini-icon').first().click()
  await button(page, '删除').click()
  await expect(page.locator('.analogy-paper')).toHaveCount(1)
  await button(page, '追问').click()
  await expect(page.locator('.question')).toHaveCount(2)
  await page.locator('.answer-box textarea').first().fill('不知道')
  await button(page, '提交回答').first().click()
  await expect(page.locator('.dialogue')).toContainText('采纳建议')
  const mastery = node(page, 'kv').locator('.mastery')
  await expect(mastery).toHaveClass(/vague/)
  await page.locator('.dialogue button').click()
  await expect(mastery).toHaveClass(/weak/)
})

test('连线选择对比，在抽屉中查看对照表', async ({ page }) => {
  const from = node(page, 'ar').locator('.react-flow__handle-bottom')
  const to = node(page, 'attention').locator('.react-flow__handle-top')
  await from.dragTo(to)
  await page.locator('.connect-menu').getByText('对比异同').click({ timeout: 4500 })
  await expect(page.locator('.relation-note[open] table')).toBeVisible()
  await expect(page.locator('.edge-label.compare')).toHaveCount(2)
})

test('拖动卡片保存坐标，刷新后可以双击编辑', async ({ page }) => {
  const ar = node(page, 'ar')
  const box = (await ar.boundingBox())!
  const p = await ar.evaluate((n) => n.style.transform)
  await page.mouse.move(box.x + 40, box.y + 30)
  await page.mouse.down()
  await page.mouse.move(box.x + 94, box.y + 120, { steps: 12 })
  await page.mouse.up()
  await expect.poll(() => ar.evaluate((n) => n.style.transform)).not.toBe(p)
  const moved = await ar.evaluate((n) => n.style.transform)
  await saved(page, (ws) => ws.canvases[0].node_refs.some((n) => n.concept_id === 'ar' && n.y !== 0))
  await page.reload()
  await expect(ar).toBeVisible()
  await expect.poll(() => ar.evaluate((n) => n.style.transform)).toBe(moved)
  await ar.dblclick()
  await page.getByRole('textbox', { name: '概念名称' }).fill('自回归解码')
  await button(page, '保存').click()
  await expect(ar).toContainText('自回归解码')
})

test('拖到卡片正文后推导因果，关系标签支持折叠', async ({ page }) => {
  const source = node(page, 'mqa')
  await source.hover()
  await source.locator('.react-flow__handle-left').dragTo(node(page, 'kv'))
  await page.locator('.connect-menu').getByText('推导因果').click()
  const tag = page.locator('.edge-label.cause')
  await expect(tag).toBeVisible()
  await expect(page.locator('.relation-note[open]')).toContainText('减少了需要缓存')
  await tag.click()
  await expect(tag).toHaveAttribute('aria-expanded', 'false')
})

test('新建空白画布、手动添加概念、编辑笔记并保存', async ({ page }) => {
  await button(page, '切换画布').click()
  await button(page, '新建空白画布').click()
  await page.getByLabel('画布名称').fill('我的学习项目')
  await button(page, '保存').click()
  await expect(page.locator('.concept')).toHaveCount(0)
  await button(page, '手动新建概念').click()
  await page.getByLabel('概念名称').fill('测试概念')
  await page.getByLabel('核心定义').fill('手工创建的定义')
  await button(page, '保存').click()
  await button(page, '编辑笔记').click()
  await page.getByRole('dialog').getByRole('textbox').fill('一段需要保存的内容')
  await button(page, '保存').click()
  await saved(page, (ws) => ws.global_concepts.some((c) => c.notes === '一段需要保存的内容'))
  await page.reload()
  await page.locator('.concept').first().click()
  await expect(page.locator('.fold.notes')).toContainText('一段需要保存的内容')
})

test.describe('触屏', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('窄屏单击卡片后可在详情中操作并返回', async ({ page }) => {
    await expect(page.locator('.inspector')).toHaveCount(0)
    const ar = node(page, 'ar')
    await expect.poll(async () => (await ar.boundingBox())?.width ?? 0).toBeGreaterThan(140)
    await ar.tap()
    const sheet = page.locator('.inspector .overview')
    await expect(sheet).toBeVisible()
    for (const name of ['编辑概念', '生成类比', '生成追问', '关联其他概念']) {
      await expect(sheet.getByRole('button', { name, exact: true })).toBeVisible()
    }
    await sheet.getByRole('button', { name: '生成类比', exact: true }).tap()
    await expect(page.locator('.analogy-paper')).toHaveCount(2)
    await button(page, '收起详情').tap()
    await expect(page.locator('.inspector')).toHaveCount(0)
  })

  test('可不拖线而直接选择目标并对比', async ({ page }) => {
    await node(page, 'ar').tap()
    await button(page, '关联其他概念').tap()
    const modal = page.getByRole('dialog')
    await modal.locator('select').selectOption('kv')
    await modal.getByRole('button', { name: '对比异同' }).tap()
    await expect(page.locator('.relation-note[open] table')).toBeVisible()
    await saved(page, (ws) =>
      ws.global_edges.some((e) => e.source === 'ar' && e.target === 'kv' && e.relation_type === 'compare'),
    )
  })
})

test('拖入 Markdown 文件后先预览，确认后才拆解新画布', async ({ page }) => {
  const text = '光合作用是植物利用光能合成有机物的过程。\n叶绿素用于吸收光能。'
  const dataTransfer = await page.evaluateHandle((body) => {
    const items = new DataTransfer()
    items.items.add(new File([body], '植物学习.md', { type: 'text/markdown' }))
    return items
  }, text)
  await page.locator('.react-flow__pane').dispatchEvent('drop', { dataTransfer })
  await dataTransfer.dispose()
  await expect(page.getByRole('dialog').locator('textarea')).toHaveValue(text)
  await expect(page.locator('.concept.draft')).toHaveCount(2)
  await page.getByRole('dialog').getByText('新建画布', { exact: true }).click()
  await button(page, '拆解并建图').click()
  await expect(button(page, '切换画布')).toContainText('植物学习')
  await expect(page.locator('.concept.draft')).toHaveCount(2)
  await saved(page, (ws) => ws.canvases.some((c) => c.title === '植物学习'))
})

test('演示模式不可请求模型，刷新配置后需显式点击才测试连通性', async ({ page }) => {
  const status = button(page, '服务状态')
  await expect(status).toHaveText('演示模式')
  await status.click()
  await expect(button(page, '测试连通性')).toBeDisabled()
  const config = { mode: 'model', model: 'test-model', status: 'ok', detail: '配置已读取' }
  let probes = 0
  await page.route('**/api/health', (route) => route.fulfill({ json: config }))
  await page.route('**/api/health/test', (route) => {
    probes++
    return route.fulfill({ json: { ...config, detail: '已完成简短测试' } })
  })
  await button(page, '刷新配置').click()
  await expect(page.getByRole('dialog')).toContainText('已配置（模型模式）')
  expect(probes).toBe(0)
  await button(page, '测试连通性').click()
  await expect(page.getByRole('dialog')).toContainText('已完成简短测试')
  expect(probes).toBe(1)
  await page.keyboard.press('Escape')
  await expect(status).toHaveText('模型已连接')
})

test('流式任务中止后不会保存半条类比', async ({ page }) => {
  await button(page, '类比').click()
  await expect(page.locator('.stream')).toBeVisible()
  await page.locator('.stream button').click()
  await expect(page.locator('.stream')).toHaveCount(0)
  await expect(page.locator('.analogy-paper')).toHaveCount(1)
  await button(page, 'Agent 协作日志').click()
  await expect(page.locator('.logs')).toContainText('任务已取消')
})
