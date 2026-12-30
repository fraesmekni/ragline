import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { authOptions } from "./auth-options";
import { getClient, getDb } from "./db";

function createAuth() {
  return betterAuth({
    ...authOptions,
    database: mongodbAdapter(getDb(), { client: getClient() }),
  });
}

const cache = globalThis as typeof globalThis & {
  __auth?: ReturnType<typeof createAuth>;
};

/** Login, with users and sessions stored in MongoDB. Created on first use. */
export function getAuth() {
  cache.__auth ??= createAuth();
  return cache.__auth;
}

/** MongoDB creates the login collections (auth_user, auth_session...) by itself. */
export async function authReady(): Promise<void> {}
