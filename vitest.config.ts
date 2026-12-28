import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Integration tests need real services: run them with `pnpm test:integration`.
    exclude: ["test/**/*.integration.test.ts", "node_modules/**"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reporter: ["text", "html"],
      // CI fails if coverage drops below these.
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
});
