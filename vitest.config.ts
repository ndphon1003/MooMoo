import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Same alias as apps/api/tsconfig.json, so API tests can import '@/lib/...'.
  resolve: { alias: { '@': fileURLToPath(new URL('./apps/api/src', import.meta.url)) } },
  test: {
    include: ['{apps,packages}/**/*.test.ts', 'infra/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.next/**', '**/cdk.out/**'],
    // Synthesizing the CDK stack takes a few seconds.
    testTimeout: 60_000,
  },
});
