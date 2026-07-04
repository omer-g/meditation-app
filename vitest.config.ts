import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    // Mirror the "@/..." alias used across src so imports resolve in tests.
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // Unit tests live next to the code under src as *.test.ts. Playwright owns
    // tests/ and tests-examples/ (*.spec.ts) — keep the two runners from
    // grabbing each other's files.
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
