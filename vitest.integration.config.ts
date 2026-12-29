import { defineConfig } from "vitest/config";

// Runs tests against real services (MongoDB Atlas, Postgres). Reads MONGODB_URI and
// DATABASE_URL from .env; each suite is skipped when its variable is missing.
export default defineConfig({
  test: {
    include: ["test/**/*.integration.test.ts"],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
