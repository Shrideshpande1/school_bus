import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import react from 'eslint-plugin-react';

export default [
  { ignores: ['dist/', 'node_modules/', 'coverage/'] },
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh, react },
    settings: { react: { version: 'detect' } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      'no-var': 'error',
      /** Catches a typo'd or unimported identifier before it is a runtime crash. */
      'no-undef': 'error',
      /**
       * The same, for JSX, which `no-undef` cannot see.
       *
       * `<Foo />` is a JSXIdentifier and the base rule does not resolve it, so
       * a component used but never imported was a blank screen at runtime and
       * completely silent at build time (B-17). It cost an afternoon once and
       * half an hour again while the drag-and-drop confirmation was being
       * written — the dialog was in the tree, the handler fired, the rule
       * matched, and nothing appeared. One rule, and the whole class is gone.
       */
      'react/jsx-no-undef': 'error',
      'prefer-const': 'error',
      /**
       * Without eslint-plugin-react, the base rule cannot see that a binding is
       * used inside JSX, so `const Icon = ...; <Icon />` reads as unused.
       * Components and component props are PascalCase by convention, so those
       * are exempt — the same approach the Vite React template takes.
       */
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^(_|[A-Z])', varsIgnorePattern: '^(_|[A-Z])' },
      ],
      'no-console': ['warn', { allow: ['error', 'warn'] }],
      eqeqeq: ['error', 'smart'],
      'object-shorthand': 'warn',
    },
  },
  {
    files: ['tests/**/*.{js,jsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: { 'no-console': 'off' },
  },
  /**
   * The service worker runs in a worker global scope, not a window: `self`,
   * `caches`, `clients` and the rest are not `globals.browser`. Without this it
   * lints as a file full of undefined identifiers, which would make `no-undef`
   * — the rule that exists here to catch exactly that mistake — useless noise
   * and tempt somebody to silence it everywhere.
   */
  {
    files: ['public/sw.js'],
    languageOptions: { globals: { ...globals.serviceworker } },
  },
];
