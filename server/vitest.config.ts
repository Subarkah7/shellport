import { defineConfig } from 'vitest/config'

// Butuh Postgres test: `npm run test:ssh:up` di root (service postgres, 127.0.0.1:5433).
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000
  }
})
