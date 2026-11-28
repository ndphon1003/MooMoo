import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/.next/**', '**/cdk.out/**', '**/next-env.d.ts', 'mobile/**/build/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['apps/api/**/*.{ts,tsx}'],
    plugins: { '@next/next': nextPlugin },
    rules: { ...nextPlugin.configs.recommended.rules, ...nextPlugin.configs['core-web-vitals'].rules },
    settings: { next: { rootDir: 'apps/api' } },
  },
  {
    // Route handlers stay thin: database access lives in src/features/*/service.ts.
    files: ['apps/api/app/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: '@prisma/client', message: 'Call a feature service instead of the database.' }],
          patterns: [
            { group: ['@/lib/db'], message: 'Call a feature service instead of the database.' },
            {
              group: ['@/features/*/*'],
              message: "Import a feature through its index: '@/features/<name>'.",
            },
          ],
        },
      ],
    },
  },
  {
    // Features talk to each other only through their public index.ts.
    files: ['apps/api/src/features/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/features/*/*'],
              message: "Import a feature through its index: '@/features/<name>'.",
            },
          ],
        },
      ],
    },
  },
  prettier,
);
