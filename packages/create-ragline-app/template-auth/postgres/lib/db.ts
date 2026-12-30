import { Pool } from "pg";

// One connection pool for login and chats, kept across hot reloads in development.
const cache = globalThis as typeof globalThis & { __appPool?: Pool };

/** The app's PostgreSQL connection pool, from DATABASE_URL. */
export function getPool(): Pool {
  cache.__appPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
  return cache.__appPool;
}
