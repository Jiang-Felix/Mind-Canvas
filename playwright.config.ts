import { defineConfig } from '@playwright/test'

const python =
  process.platform === 'win32' ? '.\\backend\\.venv\\Scripts\\python.exe' : './backend/.venv/bin/python'
const api = 'http://127.0.0.1:18000'
const baseURL = 'http://127.0.0.1:15173'

export default defineConfig({
  testDir: './e2e',
  // Never reuse an existing dev server. Both readiness checks must hit the test-only API.
  webServer: [
    {
      command: python + ' -m uvicorn e2e.server:app --host 127.0.0.1 --port 18000 --log-level warning',
      url: api + '/api/__e2e__/ready',
      reuseExistingServer: false,
    },
    {
      command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 15173 --strictPort',
      env: { API_ORIGIN: api, VITE_CACHE_DIR: 'node_modules/.vite-e2e' },
      url: baseURL + '/api/__e2e__/ready',
      reuseExistingServer: false,
    },
  ],
  use: {
    baseURL,
    channel: 'chrome',
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    trace: 'retain-on-failure',
  },
})
