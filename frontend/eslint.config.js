import js from '@eslint/js'
import globals from 'globals'
import astro from 'eslint-plugin-astro'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import tsParser from '@typescript-eslint/parser'

// Reglas recomendadas de ESLint, Astro y React. Solo errores reales; el estilo lo pone Prettier.
export default [
  { ignores: ['dist/', '.astro/', '.wrangler/', 'node_modules/', 'coverage/', '.vercel/'] },
  js.configs.recommended,
  ...astro.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true },
      ],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    // La cabecera de algunos .astro usa TypeScript (interface Props, tipos).
    files: ['**/*.astro'],
    languageOptions: { parserOptions: { parser: tsParser, extraFileExtensions: ['.astro'] } },
  },
  {
    files: ['**/*.jsx'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    settings: { react: { version: 'detect' } },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs['jsx-runtime'].rules,
      'react/prop-types': 'off',
      // Los archivos importan React (los tests usan el runtime clásico): cuenta como uso.
      'react/jsx-uses-react': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['tests/**/*.{js,jsx}', 'vitest*.js'],
    languageOptions: { globals: { ...globals.browser, ...globals.node, ...globals.vitest } },
  },
]
