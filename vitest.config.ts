import { defineConfig } from 'vitest/config'

// Server and client unit/integration tests. A throwaway local redis-server is started for them (tests/redis-setup.ts).
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/redis-setup.ts'],
    // One Redis for all files: run files one after another so FLUSHDB in one never hits another.
    fileParallelism: false,
    testTimeout: 15_000,
  },
})
