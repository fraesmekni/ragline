import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { authOptions } from "./auth-options";
import { getPool } from "./db";

function createAuth() {
  return betterAuth({ ...authOptions, database: getPool() });
}

const cache = globalThis as typeof globalThis & {
  __auth?: ReturnType<typeof createAuth>;
  __authReady?: Promise<void>;
};

/** Login, with users and sessions stored in PostgreSQL. Created on first use. */
export function getAuth() {
  cache.__auth ??= createAuth();
  return cache.__auth;
}

/** Creates the login tables (auth_user, auth_session...) on first use, if they are missing. */
export function authReady(): Promise<void> {
  cache.__authReady ??= getMigrations(getAuth().options)
    .then(({ runMigrations }) => runMigrations())
    .catch((err: unknown) => {
      cache.__authReady = undefined; // try again on the next request
      throw err;
    });
  return cache.__authReady;
}
