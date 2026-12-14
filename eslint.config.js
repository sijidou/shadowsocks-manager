module.exports = [
  {
    ignores: [
      'node_modules/**',
      'plugins/webgui/libs/**',
      'plugins/freeAccount/libs/**',
      'docs/**',
      'plugins/webgui/views/**',
    ],
  },
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
    },
    rules: {
      semi: 'error',
      'no-unreachable': 'error',
      'no-dupe-keys': 'error',
      'eol-last': 'error',
      'no-console': 'off',
    },
  },
  {
    files: ['plugins/webgui/public/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
  },
];
