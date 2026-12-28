import { defineConfig } from "vitest/config";

// Runs tests against real services (MongoDB Atlas). Reads MONGODB_URI from .env.
export default defineConfig({
  test: {
    include: ["test/**/*.integration.test.ts"],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
