import { toNextJsHandler } from "better-auth/next-js";
import { authReady, getAuth } from "@/lib/auth";

export const runtime = "nodejs";

/** Wrong passwords allowed per email address before it is locked for a while. */
const MAX_FAILURES = 10;
const LOCK_MS = 15 * 60_000;

// Failed sign-ins per email, on this server. Stops password guessing on one
// account even when an attacker fakes a new IP address for every attempt.
const cache = globalThis as typeof globalThis & {
  __signInFailures?: Map<string, { count: number; until: number }>;
};
const failures = (cache.__signInFailures ??= new Map());

async function emailOf(request: Request): Promise<string | undefined> {
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as { email?: unknown } | null;
  return typeof body?.email === "string" ? body.email.trim().toLowerCase() : undefined;
}

async function handle(request: Request): Promise<Response> {
  await authReady();
  const signIn =
    request.method === "POST" && new URL(request.url).pathname.endsWith("/sign-in/email");
  const email = signIn ? await emailOf(request) : undefined;
  const now = Date.now();
  const entry = email ? failures.get(email) : undefined;
  if (entry && entry.until <= now) failures.delete(email as string);
  else if (entry && entry.count >= MAX_FAILURES) {
    return Response.json(
      {
        code: "TOO_MANY_ATTEMPTS",
        message: "Too many wrong passwords for this email. Try again in 15 minutes.",
      },
      { status: 429 },
    );
  }

  const response = await getAuth().handler(request);
  if (email) {
    if (response.ok) failures.delete(email);
    else if (response.status === 401) {
      const count = (failures.get(email)?.count ?? 0) + 1;
      failures.set(email, { count, until: now + LOCK_MS });
      if (failures.size > 10_000) {
        for (const [key, value] of failures) if (value.until <= now) failures.delete(key);
      }
    }
  }
  return response;
}

/** Sign-up, sign-in, sign-out and sessions, handled by Better Auth. */
export const { GET, POST } = toNextJsHandler(handle);
