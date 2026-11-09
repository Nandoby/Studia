// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import pluginVue from "eslint-plugin-vue";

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
  ...pluginVue.configs["flat/recommended"],
  {
    // ADR-0006 : aucun texte en dur dans les templates, tout passe par l'i18n.
    files: ["**/*.vue"],
    languageOptions: {
      parserOptions: { parser: tseslint.parser, extraFileExtensions: [".vue"] },
    },
    rules: {
      "no-undef": "off", // auto-imports Nuxt ; TypeScript vérifie déjà les noms
      "vue/no-bare-strings-in-template": "error",
      "vue/multi-word-component-names": "off",
      "vue/require-default-prop": "off",
      "vue/singleline-html-element-content-newline": "off",
      "vue/max-attributes-per-line": "off",
      "vue/html-self-closing": "off",
      "vue/html-closing-bracket-newline": "off",
      "vue/html-indent": "off",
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
