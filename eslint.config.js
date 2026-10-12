import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/dist-e2e/**', '**/playwright-report/**', '**/test-results/**', '**/.wrangler/**', 'legacy/**', '.claude/**', 'design-system/**', '**/buildCaseHtml.ts', '**/legacyData.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // The page's own start-up guard: a plain script that runs in the browser before the app.
  { files: ['apps/web/public/boot-guard.js'], languageOptions: { globals: globals.browser }, rules: { 'no-unused-vars': ['error', { caughtErrors: 'none' }], '@typescript-eslint/no-unused-vars': 'off' } },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
);
