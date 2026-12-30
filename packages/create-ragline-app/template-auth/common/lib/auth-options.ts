import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { emailEnabled, emails, sendEmail } from "./email";

const env = process.env;

/**
 * Who may create an account, from ALLOWED_EMAILS: "ada@example.com, @example.com".
 * Empty: anyone. A domain (@example.com) only admits addresses that are proven:
 * verified by Google or GitHub, or confirmed by email when emails are sent.
 */
const allowed = (env.ALLOWED_EMAILS ?? "")
  .split(",")
  .map((entry) => entry.trim().toLowerCase())
  .filter(Boolean);

export function mayCreateAccount(email: string, verified: boolean): boolean {
  if (allowed.length === 0) return true;
  const address = email.trim().toLowerCase();
  return allowed.some((entry) =>
    entry.startsWith("@")
      ? (verified || emailEnabled) && address.endsWith(entry)
      : address === entry,
  );
}

/** Sign-in with Google or GitHub appears once its keys are in .env.local. */
export const providers = {
  google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
  github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
  /** Emails are sent: confirm your email, forgot password. */
  email: emailEnabled,
};

/** Login settings shared by every database. Docs: https://www.better-auth.com/docs */
export const authOptions = {
  // Read from BETTER_AUTH_SECRET (generated in .env.local) and BETTER_AUTH_URL.
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    autoSignIn: true,
    // With emails: an account works once its email is confirmed. Signing up with an
    // email that already has an account answers like a new sign-up, so nobody can
    // find out who has an account; the owner gets an email instead.
    requireEmailVerification: emailEnabled,
    revokeSessionsOnPasswordReset: true,
    ...(emailEnabled
      ? {
          sendResetPassword: async ({ user, url }) =>
            sendEmail({ to: user.email, ...emails.reset(url) }),
          onExistingUserSignUp: async ({ user }) =>
            sendEmail({ to: user.email, ...emails.existing() }),
        }
      : {}),
  },
  ...(emailEnabled
    ? {
        emailVerification: {
          sendOnSignUp: true,
          sendOnSignIn: true,
          autoSignInAfterVerification: true,
          sendVerificationEmail: async ({ user, url }) =>
            sendEmail({ to: user.email, ...emails.verify(url) }),
        },
      }
    : {}),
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
  // In development, the app also works at http://127.0.0.1 and on any port.
  // In production, only your site's address (BETTER_AUTH_URL) is trusted.
  trustedOrigins:
    process.env.NODE_ENV === "production"
      ? []
      : ["http://localhost:*", "http://127.0.0.1:*"],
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
