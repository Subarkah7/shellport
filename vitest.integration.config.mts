import { defineConfig } from 'vitest/config'
import base from './vitest.config.mjs'

// Butuh server uji: npm run test:ssh:up
export default defineConfig({
  resolve: base.resolve,
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false
  }
})
