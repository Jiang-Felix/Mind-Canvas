import { test as base, expect, type Page } from '@playwright/test'
import type { Workspace } from '../src/model'

// The context and its API requests share a test session. Browser storage starts empty for every test.
export const test = base.extend({
  extraHTTPHeaders: async ({ playwright, baseURL }, use) => {
    if (baseURL !== 'http://127.0.0.1:15173') throw new Error('仅允许使用隔离测试服务。')
    const admin = await playwright.request.newContext({ baseURL })
    try {
      const response = await admin.post('/api/__e2e__/session', { failOnStatusCode: true })
      const { token } = await response.json()
      expect(token).toMatch(/^[a-f0-9]{32}$/)
      try {
        await use({ 'X-MindCanvas-Test': token })
      } finally {
        await admin.delete('/api/__e2e__/session/' + token, { failOnStatusCode: true })
      }
    } finally {
      await admin.dispose()
    }
  },
})

export { expect, type Page }
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export const node = (page: Page, id: string) => page.locator('.react-flow__node[data-id="' + id + '"]')

export async function saved(page: Page, check: (workspace: Workspace) => boolean) {
  await expect
    .poll(async () => {
      const response = await page.request.get('/api/workspace', { failOnStatusCode: true })
      const { workspace } = await response.json()
      return workspace != null && check(workspace)
    })
    .toBe(true)
}
