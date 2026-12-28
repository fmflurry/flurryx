import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      "packages/*/vitest.config.ts",
      "skills/*/evals/vitest.config.ts",
      "samples/taskflurry/vitest.config.ts",
    ],
  },
});
