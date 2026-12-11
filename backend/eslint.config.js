import js from '@eslint/js'
import globals from 'globals'

// Reglas recomendadas de ESLint + Node. Solo errores reales; el estilo lo pone Prettier.
export default [
  { ignores: ['node_modules/', 'coverage/', 'tests/fixtures/'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      // Variables sin usar: error, salvo las que empiezan por _ (a propósito).
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true },
      ],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['tests/**/*.js', 'vitest*.js'],
    languageOptions: { globals: { ...globals.node, ...globals.vitest } },
  },
]
