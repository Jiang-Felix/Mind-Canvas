import { button, expect, node, saved, test, type Page } from './fixture'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(node(page, 'kv')).toBeVisible()
})
async function start(page: Page) {
  await button(page, '规划复习路径').click()
  await button(page, '进入复习模式').click()
  await expect(page.locator('.review-guide')).toBeVisible()
}

test('从最后一步开始会回到未完成的概念，全部完成才结算', async ({ page }) => {
  await start(page)
  await page.locator('.review-step-pill').last().click()
  await expect(page.locator('.review-progress-text')).toContainText('第 5 / 5 步 · 已复习 0')
  await button(page, '完成本步并继续').click()
  await expect(page.locator('.review-progress-text')).toContainText('第 1 / 5 步 · 已复习 1')
  for (let i = 0; i < 3; i++) await button(page, '完成本步并继续').click()
  await expect(page.locator('.review-progress-text')).toContainText('第 4 / 5 步 · 已复习 4')
  await button(page, '完成本次复习').click()
  await expect(page.locator('.review-progress-text')).toHaveText('已完成 · 5 / 5')
  await expect(page.locator('.review-summary')).toBeVisible()
  await button(page, '返回编辑模式').click()
  await page.locator('.plan-enter-review').click()
  await expect(page.locator('.review-progress-text')).toContainText('第 1 / 5 步 · 已复习 0')
})

test('仅看薄弱时改为已掌握不会跳步，知识大脑与画布各自断点续学', async ({ page }) => {
  await button(page, '规划复习路径').click()
  await page.locator('.step .check').first().click()
  await expect(page.locator('.resume-review-pill')).toContainText('1 / 5')
  await button(page, '知识大脑').click()
  await button(page, '仅看薄弱').click()
  await start(page)
  const progress = page.locator('.review-progress-text')
  await expect(progress).toContainText('第 1 / 3 步')
  const first = await page.locator('.review-step-pill.current .review-step-name').innerText()
  await page.locator('.review-mastery-bar button.mastered').click()
  await expect(page.locator('.review-step-pill.current .review-step-name')).toHaveText(first)
  await expect(progress).toContainText('第 1 / 3 步')
  await button(page, '完成本步并继续').click()
  await button(page, '退出复习').click()
  await expect(page.locator('.derive-filtered')).toContainText('2 个筛选结果')
  await saved(
    page,
    (w) =>
      w.brain_review_session?.current_index === 1 &&
      w.brain_review_session.node_ids.length === 3 &&
      w.canvases[0].review_session?.completed_node_ids.length === 1,
  )
  await page.reload()
  await expect(page.locator('.resume-review-pill')).toContainText('1 / 5')
  await button(page, '知识大脑').click()
  await expect(page.locator('.resume-review-pill')).toContainText('1 / 3')
  await page.locator('.resume-review-pill').click()
  await expect(progress).toContainText('第 2 / 3 步 · 已复习 1')
})

test('未保存的笔记在跳步前可继续编辑，临时追问失败保留输入，摘录不会被笔记草稿覆盖', async ({ page }) => {
  await start(page)
  await button(page, '添加笔记').click()
  const editor = page.locator('.review-note-editor textarea')
  const text = '这一行是手写的学习笔记'
  await editor.fill(text)
  await button(page, '完成本步并继续').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('笔记尚未保存')
  await dialog.getByText('取消', { exact: true }).click()
  await expect(editor).toHaveValue(text)
  await button(page, '追问当前概念').click()
  const prompt = page.locator('.review-chat-drawer textarea')
  const question = '请给一个反例。'
  await prompt.fill(question)
  await page.route(
    '**/api/agents/chat?stream=true',
    (route) => route.fulfill({ status: 503, json: { detail: '服务暂不可用' } }),
    { times: 1 },
  )
  await button(page, '发送追问').click()
  await expect(button(page, '发送追问')).toBeEnabled()
  await expect(prompt).toHaveValue(question)
  await button(page, '发送追问').click()
  await page.locator('.review-chat-attach').click()
  await button(page, '关闭追问抽屉').click()
  const combined = await editor.inputValue()
  expect(combined.startsWith(text + '\n\n')).toBe(true)
  await page.locator('.review-step-pill').nth(1).click()
  await button(page, '保存并继续').click()
  await expect(page.locator('.review-progress-text')).toContainText('第 2 / 5 步')
  await saved(
    page,
    (w) =>
      w.global_concepts.some((c) => c.notes === combined) &&
      w.canvases[0].review_session?.current_index === 1,
  )
})

test.describe('窄屏复习', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  test('首屏展示目标与掌握度，追问输入和切换步骤无需横向滚动', async ({ page }) => {
    await start(page)
    await expect(page.locator('.review-guide')).toBeInViewport()
    await expect(page.locator('.review-progress-text')).toBeInViewport()
    await expect(page.locator('.review-next-btn')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.review-mastery-bar button.mastered')).toBeInViewport({ ratio: 1 })
    await button(page, '追问当前概念').tap()
    await expect(page.locator('.review-chat-drawer textarea')).toBeInViewport({ ratio: 1 })
    await expect(button(page, '发送追问')).toBeInViewport({ ratio: 1 })
    await button(page, '关闭追问抽屉').tap()
    await page.locator('.review-step-pill').last().tap()
    await expect(page.locator('.review-step-pill.current')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.review-guide')).toBeInViewport()
    expect(await page.locator('.review-workbench').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  })
})
