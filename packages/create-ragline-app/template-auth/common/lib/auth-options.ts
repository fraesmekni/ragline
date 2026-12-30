import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";

const env = process.env;

/**
 * Who may create an account, from ALLOWED_EMAILS: "ada@example.com, @example.com".
 * Empty: anyone. A domain (@example.com) only admits addresses Google or GitHub
 * has verified, because email-and-password sign-ups don't prove the address.
 */
const allowed = (env.ALLOWED_EMAILS ?? "")
  .split(",")
  .map((entry) => entry.trim().toLowerCase())
  .filter(Boolean);

export function mayCreateAccount(email: string, verified: boolean): boolean {
  if (allowed.length === 0) return true;
  const address = email.trim().toLowerCase();
  return allowed.some((entry) =>
    entry.startsWith("@") ? verified && address.endsWith(entry) : address === entry,
  );
}

/** Sign-in with Google or GitHub appears once its keys are in .env.local. */
export const providers = {
  google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
  github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
};

/** Login settings shared by every database. Docs: https://www.better-auth.com/docs */
export const authOptions = {
  // Read from BETTER_AUTH_SECRET (generated in .env.local) and BETTER_AUTH_URL.
  emailAndPassword: { enabled: true, minPasswordLength: 8, autoSignIn: true },
  socialProviders: {
    ...(providers.google
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID as string,
            clientSecret: env.GOOGLE_CLIENT_SECRET as string,
          },
        }
      : {}),
    ...(providers.github
      ? {
          github: {
            clientId: env.GITHUB_CLIENT_ID as string,
            clientSecret: env.GITHUB_CLIENT_SECRET as string,
          },
        }
      : {}),
  },
  // Own table names, so they never clash with tables already in your database.
  user: { modelName: "auth_user" },
  session: { modelName: "auth_session" },
  account: { modelName: "auth_account" },
  verification: { modelName: "auth_verification" },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          if (!mayCreateAccount(user.email, user.emailVerified)) {
            throw new APIError("FORBIDDEN", {
              message:
                "This email can't create an account here. Ask the owner for access.",
            });
          }
        },
      },
    },
  },
  // Limits sign-in attempts per IP address (in production). Kept in the database,
  // so they hold across server instances. Behind your own proxy, see README.
  rateLimit: { storage: "database", modelName: "auth_rate_limit" },
  telemetry: { enabled: false },
  plugins: [nextCookies()],
} satisfies Partial<BetterAuthOptions>;
