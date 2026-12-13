import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/dist-e2e/**', '**/dist-update*/**', '**/dist-beta*/**', '**/test-results-beta*/**', '**/playwright-report-beta/**', '**/playwright-report/**', '**/playwright-report-update/**', '**/test-results/**', '**/test-results-update*/**', '**/.wrangler/**', 'legacy/**', '.claude/**', 'design-system/**', '**/buildCaseHtml.ts', '**/legacyData.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // The page's own start-up guard: a plain script that runs in the browser before the app.
  // The same for the by-hand reset page's script.
  { files: ['apps/web/public/boot-guard.js', 'apps/web/public/reset.js'], languageOptions: { globals: globals.browser }, rules: { 'no-unused-vars': ['error', { caughtErrors: 'none' }], '@typescript-eslint/no-unused-vars': 'off' } },
  // The script the offline worker loads first (the app's page from the network first): a plain service-worker script.
  { files: ['apps/web/public/shell-sw.js'], languageOptions: { globals: globals.serviceworker }, rules: { 'no-unused-vars': ['error', { caughtErrors: 'none' }], '@typescript-eslint/no-unused-vars': 'off' } },
  // Build helper scripts in the web package run in Node.
  { files: ['apps/web/scripts/*.mjs', 'apps/web/e2e/beta/support/*.mjs'], languageOptions: { globals: globals.node } },
  { files: ['**/*.cjs'], languageOptions: { globals: globals.node } },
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
