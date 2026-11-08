import { defineConfig } from "tsdown";

// ADR-0003 : les packages internes @studia/* (consommés en source TS) sont inclus dans le bundle ;
// les dépendances npm restent externes et sont installées par `pnpm deploy --prod`.
export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  platform: "node",
  target: "node24",
  sourcemap: true,
  clean: true,
  deps: { alwaysBundle: [/^@studia\//] },
});
