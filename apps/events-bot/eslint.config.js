import js from "@eslint/js"
import globals from "globals"
import tseslint from "typescript-eslint"

export default [
  { ignores: ["node_modules", ".wrangler", "eslint.config.js", "*.config.*"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.serviceworker,
      parserOptions: {
        project: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-restricted-types": [
        "error",
        {
          types: {
            unknown: "Use a specific type or an interface instead of unknown.",
          },
        },
      ],
    },
  },
  {
    // Tests run in Node against an in-memory SQLite stand-in for D1.
    files: ["test/**/*.ts"],
    languageOptions: { globals: globals.node },
  },
]
