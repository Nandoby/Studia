// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/.nuxt/**",
      "**/.output/**",
      "**/.turbo/**",
      "apps/worker-py/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  {
    // ADR-0004 : du SQL brut construit à partir d'une saisie pourrait faire `RESET ROLE`
    // ou `set_config('app.user_id', …)` et sortir de l'isolation RLS. Réservé à packages/db.
    ignores: ["packages/db/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[object.name='sql'][property.name='raw']",
          message: "sql.raw est interdit hors packages/db (ADR-0004).",
        },
        {
          selector: "CallExpression[callee.property.name='unsafe']",
          message: ".unsafe() est interdit hors packages/db (ADR-0004).",
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "postgres", message: "Passer par @studia/db (createDb, withUser)." },
            { name: "drizzle-orm", message: "Importer les opérateurs depuis @studia/db." },
          ],
        },
      ],
    },
  },
);
