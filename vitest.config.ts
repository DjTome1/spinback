import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The persistent module cache got corrupted twice on Windows ("reading 'config'"):
    // the suite is small, so stability wins over cold-start speed.
    fsModuleCache: false,
    // GitHub's machines are a few times slower than a desktop PC.
    testTimeout: process.env.CI ? 20_000 : 5_000,
  },
});
