import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages}/**/*.test.ts', 'infra/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.next/**', '**/cdk.out/**'],
    // Synthesizing the CDK stack takes a few seconds.
    testTimeout: 60_000,
  },
});
