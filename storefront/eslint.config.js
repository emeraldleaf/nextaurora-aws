import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { 'react-hooks': reactHooks },
    // React's own rules, all of them. They catch what still seems to work: an Effect that sets state it
    // could have worked out, or a component that changes something while it is drawn. They were written
    // for the React Compiler, and are just as useful without it.
    rules: {
      ...reactHooks.configs['recommended-latest'].rules,
      // A missing dependency means a component that works with old values. React only warns about it.
      'react-hooks/exhaustive-deps': 'error',
    },
  },
)
