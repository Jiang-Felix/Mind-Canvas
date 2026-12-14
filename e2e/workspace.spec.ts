import { readFile } from 'node:fs/promises'
import { button, expect, node, saved, test, type Page } from './fixture'

const card = (page: Page, name: string) =>
  page.locator('.react-flow__node').filter({ has: page.getByRole('heading', { name, exact: true }) })

async function backup(page: Page) {
  await button(page, '工作区数据').click()
  const downloaded = page.waitForEvent('download')
  await button(page, '导出工作区 JSON').click()
  return (await downloaded).path()
}

async function chooseBackup(page: Page, file: string | Buffer) {
  await button(page, '工作区数据').click()
  const picker = page.waitForEvent('filechooser')
  await button(page, '导入工作区 JSON').click()
  await (
    await picker
  ).setFiles(
    typeof file === 'string' ? file : { name: 'backup.json', mimeType: 'application/json', buffer: file },
  )
}

async function rename(page: Page, title: string) {
  await button(page, '切换画布').click()
  await button(page, '重命名当前画布').click()
  await page.getByRole('textbox', { name: '画布名称' }).fill(title)
  await button(page, '保存').click()
  await expect(button(page, '切换画布')).toContainText(title)
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(card(page, 'KV Cache 机制')).toBeVisible()
})

test('自动排版和纸墨主题在刷新后保留', async ({ page }) => {
  const kv = card(page, 'KV Cache 机制')
  const position = () => kv.evaluate((node) => node.style.transform)
  const original = await position()
  await button(page, '自动排版').click()
  await expect.poll(position).not.toBe(original)
  const arranged = await position()
  await button(page, '更多选项').click()
  await button(page, '温润纸墨').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper')
  await saved(page, (ws) =>
    ws.canvases[0].node_refs.some((n) => n.concept_id === 'kv' && (n.x !== 360 || n.y !== 158)),
  )
  await page.reload()
  await expect(kv).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper')
  await expect.poll(position).toBe(arranged)
})

test('从导出的 JSON 文件恢复改名前的全部工作区数据', async ({ page }) => {
  const path = await backup(page)
  const original = JSON.parse(await readFile(path, 'utf8'))
  expect(original.canvases).toHaveLength(2)
  await rename(page, '临时名称')
  await saved(page, (ws) => ws.canvases[0].title === '临时名称')

  await chooseBackup(page, path)
  const writing = page.waitForResponse(
    (response) => response.url().endsWith('/api/workspace') && response.request().method() === 'PUT',
  )
  await button(page, '覆盖工作区').click()
  expect((await (await writing).json()).backup_path).toMatch(/workspace-.*\.json$/)
  await expect(button(page, '切换画布')).toContainText('大模型推理优化')
  expect(JSON.parse(await readFile(await backup(page), 'utf8'))).toEqual(original)
})

test('从薄弱概念中跨画布多选创建冲刺专题，并同步掌握度', async ({ page }) => {
  const kv = card(page, 'KV Cache 机制')
  await button(page, '知识大脑').click()
  await expect(card(page, '多查询注意力 MQA')).toHaveCount(0)
  await button(page, '仅看薄弱').click()
  await expect(card(page, '自回归生成')).toHaveCount(0)
  await kv.click()
  await card(page, '词嵌入').click({ modifiers: ['Control'] })
  await button(page, '创建冲刺画布').click()
  await button(page, '保存').click()
  await expect(button(page, '当前画布')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  await kv.click()
  await expect(page.locator('.overview')).toContainText('关联于 2 张画布')
  await kv.getByRole('button', { name: '掌握度 · 模糊' }).click()
  await button(page, '已掌握').click()
  await expect(kv.getByText('检验一下？')).toBeVisible()
  await button(page, '切换画布').click()
  await page.locator('.menu').getByRole('button', { name: '大模型推理优化' }).click()
  await expect(kv.getByRole('button', { name: '掌握度 · 已掌握' })).toBeVisible()
  await button(page, '知识大脑').click()
  await button(page, '仅看薄弱').click()
  await expect(kv).toHaveCount(0)
})

test('移出概念保留大脑数据，撤销恢复局部引用', async ({ page }) => {
  const node = card(page, '自回归生成')
  await node.click()
  await button(page, '移出画布（保留大脑记录）').click()
  await button(page, '移出').click()
  await expect(node).toHaveCount(0)
  await button(page, '知识大脑').click()
  await button(page, '跨画布关联').click()
  await expect(node).toBeVisible()
  await button(page, '当前画布').click()
  await expect(node).toHaveCount(0)
  await button(page, '撤销 (Ctrl+Z)').click()
  await expect(node).toBeVisible()
})

test('框选薄弱区并在知识大脑检索概念', async ({ page }) => {
  await button(page, '知识大脑').click()
  await button(page, '仅看薄弱').click()
  await expect(page.locator('.concept')).toHaveCount(3)
  await button(page, '框选 (S)').click()
  const bounds = await page.locator('.concept').evaluateAll((cards) => {
    const boxes = cards.map((card) => card.getBoundingClientRect())
    return {
      left: Math.min(...boxes.map((b) => b.left)),
      top: Math.min(...boxes.map((b) => b.top)),
      right: Math.max(...boxes.map((b) => b.right)),
      bottom: Math.max(...boxes.map((b) => b.bottom)),
    }
  })
  await page.mouse.move(bounds.left - 17, bounds.top + 15)
  await page.mouse.down()
  await page.mouse.move(bounds.right + 17, bounds.bottom - 15, { steps: 15 })
  await page.mouse.up()
  await expect(page.locator('.concept.selected')).toHaveCount(3)
  await button(page, '取消选择').click()
  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox', { name: '搜索概念' })
  await expect(search).toBeFocused()
  await search.fill('Cache')
  await page.locator('.search-results button').filter({ hasText: 'KV Cache' }).first().click()
  await expect(page.locator('.overview h2')).toHaveText('KV Cache 机制')
})

test('导出 Markdown 笔记并拒绝无效的 JSON 备份', async ({ page }) => {
  await button(page, '工作区数据').click()
  const downloaded = page.waitForEvent('download')
  await button(page, '导出 Markdown').click()
  expect(await readFile(await (await downloaded).path(), 'utf8')).toContain('苏格拉底自测')
  await chooseBackup(page, Buffer.from('{"canvases":[]}'))
  await expect(page.locator('.toast')).toContainText('工作区数据格式错误')
  await expect(page.locator('.concept')).toHaveCount(5)
})

test('草稿直接删除，限时撤销保留随后更新的掌握度', async ({ page }) => {
  const count = button(page, '沉淀入大脑').locator('.sync-count')
  await expect(count).toHaveText('2')
  const mqa = node(page, 'mqa')
  await mqa.click()
  await button(page, '删除草稿').click()
  await expect(mqa).toHaveCount(0)
  await expect(count).toHaveText('1')
  const kv = node(page, 'kv')
  await kv.getByRole('button', { name: '掌握度 · 模糊' }).click()
  await button(page, '薄弱').click()
  await button(page, '撤销删除').click()
  await expect(mqa.locator('.chip.analogy')).toBeVisible()
  await expect(count).toHaveText('2')
  await expect(kv.getByRole('button', { name: '掌握度 · 薄弱' })).toBeVisible()
  await saved(
    page,
    (ws) =>
      ws.global_concepts.some((c) => c.id === 'kv' && c.mastery === 'weak') &&
      ws.global_edges.some((e) => e.source === 'mqa' && e.target === 'gqa'),
  )
})

test('知识大脑显示待沉淀草稿，并可一键使用全部薄弱项创建冲刺画布', async ({ page }) => {
  await button(page, '知识大脑').click()
  await expect(page.locator('.draft-banner')).toContainText('2')
  await button(page, '仅看薄弱').click()
  await node(page, 'kv').click()
  await page.locator('.derive-filtered').click()
  await expect(button(page, '当前画布')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, '切换画布')).toContainText('薄弱概念冲刺')
  await expect(page.locator('.concept')).toHaveCount(3)
  for (const id of ['kv', 'embed', 'mask']) await expect(node(page, id)).toBeVisible()
})

test('合并备份时保留同 ID 的不同画布并复用相同概念', async ({ page }) => {
  const original = await backup(page)
  await rename(page, '独立画布')
  await saved(page, (ws) => ws.canvases[0].title === '独立画布')
  await chooseBackup(page, original)
  await button(page, '合并工作区').click()
  await saved(page, (ws) => ws.canvases.length === 3 && ws.global_concepts.length === 7)
  await button(page, '切换画布').click()
  await expect(page.locator('.menu')).toContainText('大模型推理优化')
  await expect(page.locator('.menu')).toContainText('独立画布')
})

test('从 127.0.0.1 切换到 localhost 读取同一文件，旧版本不能覆盖另一窗口', async ({
  page,
  browser,
  baseURL,
  extraHTTPHeaders,
}) => {
  await rename(page, '同步前')
  await saved(page, (ws) => ws.canvases[0].title === '同步前')
  const another = await browser.newContext({
    baseURL: baseURL!.replace('127.0.0.1', 'localhost'),
    extraHTTPHeaders,
  })
  try {
    const fresh = await another.newPage()
    await fresh.goto('/')
    await expect(button(fresh, '切换画布')).toContainText('同步前')
    await rename(fresh, '另一个窗口的修改')
    await saved(page, (ws) => ws.canvases[0].title === '另一个窗口的修改')
    await rename(page, '旧窗口的编辑')
    await expect(page.getByText('工作区已在其他窗口更新', { exact: false }).first()).toBeVisible()
    await saved(page, (ws) => ws.canvases[0].title === '另一个窗口的修改')
    await page.getByRole('alert').getByRole('button', { name: '重新载入' }).click()
    await page.getByRole('dialog').getByRole('button', { name: '重新载入' }).click()
    await expect(button(page, '切换画布')).toContainText('另一个窗口的修改')
    await expect(page.getByRole('alert')).toHaveCount(0)
  } finally {
    await another.close()
  }
})

test('顶栏查找可用键盘定位，输入时不触发画布快捷键', async ({ page }) => {
  await page.keyboard.press('h')
  await expect(button(page, '平移 (H)')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Control+f')
  const search = page.getByRole('combobox', { name: '搜索概念' })
  await expect(search).toBeFocused()
  await search.pressSequentially('kv')
  await expect(button(page, '平移 (H)')).toHaveAttribute('aria-pressed', 'true')
  await search.fill('模型架构')
  await expect(page.getByRole('option')).toHaveCount(1)
  await search.press('Enter')
  await expect(search).toHaveValue('')
  await expect(node(page, 'attention').locator('.concept')).toHaveClass(/selected/)
  await expect(button(page, '选择 (V)')).toHaveAttribute('aria-pressed', 'true')
})

test('离线编辑由浏览器缓存，重新加载后补写回服务端', async ({ page }) => {
  await page.route('**/api/workspace', (route) => route.abort('connectionfailed'))
  await rename(page, '离线保留的编辑')
  await expect(page.getByText('无法连接工作区服务', { exact: false }).first()).toBeVisible()
  await page.unroute('**/api/workspace')
  await page.reload()
  await expect(button(page, '切换画布')).toContainText('离线保留的编辑')
  await saved(page, (ws) => ws.canvases[0].title === '离线保留的编辑')
})

test('定义编辑明确影响范围，跨画布可追溯', async ({ page }) => {
  await node(page, 'attention').click()
  await expect(page.locator('.overview')).toContainText('关联于 2 张画布')
  await button(page, '编辑概念').click()
  await expect(page.getByRole('dialog')).toContainText('同步更新至知识大脑')
  await page.getByLabel('核心定义').fill('更新到所有引用该概念的画布')
  await button(page, '保存').click()
  await button(page, '切换画布').click()
  await page.locator('.menu').getByText('Transformer 基础').click()
  await expect(node(page, 'attention')).toContainText('更新到所有引用该概念的画布')
  await page.keyboard.press('Control+z')
  await expect(node(page, 'attention')).not.toContainText('更新到所有引用该概念的画布')
})

test('知识大脑提示可以直接核对并沉淀，只有确认后才添加', async ({ page }) => {
  await button(page, '知识大脑').click()
  await button(page, '立即核对沉淀').click()
  await expect(page.getByRole('dialog')).toContainText('入脑确认单')
  await expect(page.locator('.concept.draft')).toHaveCount(2)
  await button(page, '确认入脑').click()
  await button(page, '知识大脑').click()
  await expect(page.locator('.draft-banner')).toHaveCount(0)
  await expect(node(page, 'gqa')).toBeVisible()
})

test('草稿快速撤销只显示五秒，过期后仍可使用历史栈', async ({ page }) => {
  await node(page, 'mqa').click()
  await button(page, '删除草稿').click()
  await expect(button(page, '撤销删除')).toBeVisible()
  await expect(button(page, '撤销删除')).toHaveCount(0, { timeout: 7000 })
  await page.keyboard.press('Control+z')
  await expect(node(page, 'mqa')).toBeVisible()
})

test('知识大脑支持彻底删除、领域重命名、直接连线与清空画布对话，且均支持撤销', async ({ page }) => {
  // 1. 知识大脑彻底删除概念（同步清理关联画布与连线），并可 Ctrl+Z 撤销
  await button(page, '知识大脑').click()
  await card(page, '自注意力机制').click()
  await button(page, '从知识大脑彻底删除').click()
  await page.getByRole('dialog').getByRole('button', { name: '彻底删除' }).click()
  await expect(card(page, '自注意力机制')).toHaveCount(0)
  await saved(page, (ws) => !ws.global_concepts.some((c) => c.id === 'attention'))
  await page.keyboard.press('Control+z')
  await expect(card(page, '自注意力机制')).toBeVisible()
  await saved(page, (ws) => ws.global_concepts.some((c) => c.id === 'attention'))

  // 2. 知识大脑点击领域标题重命名泳道
  await page.locator('.domain', { hasText: '模型架构' }).click()
  await page.getByLabel('领域名称').fill('基础架构')
  await button(page, '保存').click()
  await expect(page.locator('.domain', { hasText: '基础架构' })).toBeVisible()
  await saved(page, (ws) => ws.global_concepts.find((c) => c.id === 'embed')?.domain_tag === '基础架构')

  // 3. 切回画布，清空对话并可撤销
  await button(page, '当前画布').click()
  await card(page, '自回归生成').click()
  await button(page, '讨论').click()
  await page.locator('.chat-starters button').first().click()
  await expect(page.locator('.chat-message.assistant')).toHaveCount(1)
  await button(page, '清空对话').click()
  await page.getByRole('dialog').getByRole('button', { name: '清空对话' }).click()
  await expect(page.locator('.chat-message')).toHaveCount(0)
  await saved(page, (ws) => (ws.canvases[0].chat_messages ?? []).length === 0)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.chat-message.assistant')).toHaveCount(1)

  // 4. 通过连线弹窗直接建立前置关系
  await node(page, 'ar').click()
  await page.keyboard.press('l')
  const dialog = page.getByRole('dialog')
  await dialog.locator('select').selectOption('attention')
  await dialog.getByRole('button', { name: '直接连线' }).click()
  await page.getByRole('dialog').locator('input').fill('配合')
  await button(page, '保存').click()
  await saved(page, (ws) =>
    ws.global_edges.some((e) => e.source === 'ar' && e.target === 'attention' && e.label === '配合'),
  )
})
