// ESLint (düz yapılandırma). `npm run lint`; CI'da her push'ta çalışır.
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  {
    ignores: ['**/node_modules/**', 'web/**', 'dist/**', 'coverage/**']
  },
  js.configs.recommended,
  {
    files: ['server/**/*.js', 'tests/**/*.js', 'windows/**/*.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.node }
    },
    rules: {
      // Boş catch yasak: hata ya loglanır ya da neden yok sayıldığı yorumla yazılır.
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-console': 'off',
      'eqeqeq': ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
      'no-throw-literal': 'error',
      'no-implicit-globals': 'error',
      'no-return-await': 'error',
      'require-atomic-updates': 'off'
    }
  }
];
