import { button, expect, node, saved, test } from './fixture'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(node(page, 'kv')).toBeVisible()
})

test('规划复习路径 -> 复习模式遮罩自测 -> 追问补笔记 -> 断点续学 -> 结算与薄弱点重规划', async ({ page }) => {
  // 1. 生成复习路径并进入复习模式
  await button(page, '规划复习路径').click()
  await expect(page.locator('.step')).toHaveCount(5)
  await expect(button(page, '进入复习模式')).toBeVisible()
  await button(page, '进入复习模式').click()

  // 2. 验证方案 A「左辅右主」双卡布局、紧凑节点、1 跳聚焦、悬停联动与放大预览浮层
  await expect(page.locator('.topbar')).toHaveCount(0)
  await expect(page.locator('.dock')).toHaveCount(0)
  await expect(page.locator('.review-topbar')).toBeVisible()
  await expect(page.locator('.review-topo-card .board.review-board')).toBeVisible()
  await expect(page.locator('.review-board .zoom')).toHaveCount(0)
  await expect(page.locator('.review-board .concept.review-compact')).toHaveCount(5)
  await expect(page.locator('.review-board .card-copy')).toHaveCount(0)
  await expect(page.locator('.review-relations-card')).toBeVisible()
  await expect(page.locator('.review-right .review-relations-card')).toHaveCount(0)
  await expect(page.locator('.review-guide')).toContainText('本步复习目标')
  await expect(page.locator('.review-progress-text')).toContainText('第 1 / 5 步')
  await expect(page.locator('.review-mastery-label')).toHaveText('掌握度：')
  await expect(page.locator('.review-empty-bar')).toHaveCount(1) // 笔记为空折叠为单行条

  // 左侧下方关联卡悬停 -> 上方矩形拓扑卡联动高亮目标节点
  const firstRel = page.locator('.review-relations-card .review-relation-item').first()
  await firstRel.hover()
  await expect(page.locator('.review-topo-card .concept.review-linked-target')).toHaveCount(1)
  await page.locator('.review-guide').hover()
  await expect(page.locator('.review-topo-card .concept.review-linked-target')).toHaveCount(0)

  // 点击矩形拓扑卡右上角「放大查看」弹出全图预览浮层，按 Esc 仅关闭浮层不退出复习
  await page.getByRole('button', { name: '放大查看' }).click()
  await expect(page.locator('.review-topo-modal')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.review-topo-modal')).toHaveCount(0)
  await expect(page.locator('.review-topbar')).toBeVisible()

  // 悬停当前激活步骤不弹预览，悬停其他步骤才弹出轻量预览卡
  await page.locator('.review-step-pill.current').hover()
  await expect(page.locator('.review-step-tooltip')).toHaveCount(0)
  await page.locator('.review-step-pill').nth(1).hover()
  await expect(page.locator('.review-step-tooltip')).toBeVisible()
  await page.locator('.review-guide').hover()
  await expect(page.locator('.review-step-tooltip')).toHaveCount(0)

  // 3. 开启遮罩自测，按 Space 揭晓，按 3 标为已掌握
  await button(page, '遮罩自测').click()
  await expect(page.locator('.review-concept .recall-wrap.is-masked')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.locator('.review-concept .recall-wrap.is-masked')).toHaveCount(0)
  await page.keyboard.press('3')
  await expect(page.locator('.review-mastery-bar button.active')).toContainText('已掌握')

  // 4. 完成第 1 步并继续，自动重新遮罩
  await button(page, '完成本步并继续').click()
  await expect(page.locator('.review-progress-text')).toContainText('第 2 / 5 步 · 已复习 1')
  await expect(page.locator('.review-concept .recall-wrap.is-masked')).toBeVisible()

  // 5. 临时追问浮层：提问、一键补充到当前节点笔记、按 Esc 先关浮层不退出复习
  await button(page, '追问当前概念').click()
  const drawer = page.locator('.review-chat-drawer')
  await expect(drawer).toBeVisible()
  await drawer.locator('.review-chat-starters button').first().click()
  await expect(drawer.locator('.review-chat-attach')).toBeVisible()
  await drawer.locator('.review-chat-attach').click()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(page.locator('.review-topbar')).toBeVisible()
  await expect(page.locator('.review-note-body')).toBeVisible()

  // 6. 再按 Esc 退出复习模式，验证进度持久化与断点续学胶囊
  await page.keyboard.press('Escape')
  await expect(page.locator('.topbar')).toBeVisible()
  await expect(page.locator('.resume-review-pill')).toContainText('继续复习 (1 / 5)')
  await saved(
    page,
    (ws) =>
      ws.canvases[0].review_session?.status === 'active' &&
      ws.canvases[0].review_session?.current_index === 1,
  )
  await page.reload()
  await expect(page.locator('.resume-review-pill')).toContainText('继续复习 (1 / 5)')
  await page.locator('.resume-review-pill').click()
  await expect(page.locator('.review-progress-text')).toContainText('第 2 / 5 步 · 已复习 1')

  // 7. 即使标为薄弱(1)也允许继续，走完剩余步骤进入结算视图
  await page.keyboard.press('1')
  await expect(page.locator('.review-mastery-bar button.active')).toContainText('薄弱')
  for (let i = 0; i < 3; i++) {
    await button(page, '完成本步并继续').click()
  }
  await button(page, '完成本次复习').click()
  await expect(page.locator('.review-summary')).toContainText('本轮复习完成')
  await expect(page.locator('.review-weak-callout')).toBeVisible()

  // 8. 针对剩余薄弱点重新规划并开启新一轮复习
  await button(page, '针对剩余薄弱点重新规划').click()
  await expect(page.locator('.review-summary')).toHaveCount(0)
  await expect(page.locator('.review-progress-text')).toContainText('第 1 /')
  await button(page, '退出复习').click()
  await expect(page.locator('.topbar')).toBeVisible()
})
