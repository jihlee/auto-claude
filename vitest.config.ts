import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/e2e.test.ts"],
    exclude: ["tests/db.test.ts"],
    testTimeout: 30000,
    hookTimeout: 20000,
  },
});
