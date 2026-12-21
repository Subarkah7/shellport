import { defineConfig } from '@playwright/test'

// E2E Electron (tidak butuh browser Playwright). Butuh server uji: npm run test:ssh:up
// Default menjalankan hasil `npm run build` (out/). Set SHELLPORT_E2E_APP=<path executable>
// untuk menguji aplikasi yang sudah di-package.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' }
})
