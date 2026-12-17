import js from '@eslint/js'
import react from 'eslint-plugin-react'
import hooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

export default [{
  files: ['src/**/*.{js,jsx}'],
  languageOptions: {
    globals: globals.browser,
    parserOptions: {ecmaFeatures: {jsx: true}},
  },
  plugins: {react, 'react-hooks': hooks},
  settings: {react: {version:'18.3'}},
  rules: {
    ...js.configs.recommended.rules,
    ...react.configs.flat.recommended.rules,
    ...react.configs.flat['jsx-runtime'].rules,
    ...hooks.configs.recommended.rules,
    'no-unused-vars': ['warn', {argsIgnorePattern:'^_', varsIgnorePattern:'^_', caughtErrorsIgnorePattern:'^_'}],
    'react/prop-types':'off',
  },
}]
