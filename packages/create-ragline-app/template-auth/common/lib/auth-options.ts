import type { BetterAuthOptions } from "better-auth";
import { nextCookies } from "better-auth/next-js";

const env = process.env;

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
  telemetry: { enabled: false },
  plugins: [nextCookies()],
} satisfies Partial<BetterAuthOptions>;
