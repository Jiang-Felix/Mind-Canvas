import { chromium } from '@playwright/test'
import { preview } from 'vite'
import assert from 'node:assert/strict'

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(response.url())
  })
  const address = server.resolvedUrls.local[0]
  // Only capture the bundled example, never material from a user's workspace.
  await page.route('**/api/workspace', (route) =>
    route.fulfill({ json: { workspace: null, revision: null } }),
  )
  await page.goto(address, { waitUntil: 'networkidle' })
  await page.locator('.concept.selected').waitFor()
  assert.equal(await page.locator('.concept').count(), 5)
  await page.locator('.brand img').evaluate((img) => img.decode())
  const capture = await page.screenshot()
  await page.locator('.edge-label.compare').click()
  await page.locator('.relation-note[open] table').waitFor()
  assert.deepEqual(await page.locator('.relation-note[open] th').allTextContents(), ['维度', 'MQA', 'GQA'])
  assert.equal((await page.request.get(address + 'api/health')).status(), 200)
  assert.deepEqual(errors, [])
  if (process.argv.includes('--capture')) {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(new URL('../docs/preview.png', import.meta.url), capture)
  }
  console.log('生产预览已通过。图标、示例画布、关系表格和接口代理均正常。')
} finally {
  await browser?.close()
  await server.close()
}
