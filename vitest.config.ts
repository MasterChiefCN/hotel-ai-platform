import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'], environment: 'node' } },
      {
        test: {
          name: 'api',
          include: ['tests/api/**/*.test.ts'],
          environment: 'node',
          setupFiles: ['tests/setup-env.ts'],
        },
      },
      {
        test: {
          name: 'database',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          testTimeout: 20000,
          hookTimeout: 60000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/**/*.ts', 'apps/api/src/**/*.ts'],
      exclude: ['**/main.ts'],
    },
  },
});
