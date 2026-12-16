import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [sveltekit(), svelteTesting()],
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    pool: 'forks',
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html'],
      reportsDirectory: 'coverage',
      include: [
        'src/lib/core/**/*.ts',
        'src/lib/server/service/**/*.ts',
        'src/lib/server/jobs/**/*.ts',
        'src/lib/server/auth/**/*.ts',
        'src/lib/ui/**/*.ts'
      ],
      exclude: [
        '**/*.test.ts',
        '**/testing.ts',
        '**/node_modules/**',
        '**/.svelte-kit/**',
        '**/drizzle/**',
        '**/build/**'
      ]
    }
  }
});
