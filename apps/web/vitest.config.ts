import { defineConfig } from "vitest/config";

// Tests unitaires du serveur Nuxt (relais d'API…). Les parcours complets sont dans e2e/.
export default defineConfig({
  test: {
    include: ["server/**/*.test.ts", "app/**/*.test.ts"],
    environment: "node",
  },
});
