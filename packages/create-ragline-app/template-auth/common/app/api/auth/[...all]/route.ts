import { createHmac, timingSafeEqual } from "node:crypto";
import { toNextJsHandler } from "better-auth/next-js";
import { authReady, getAuth } from "@/lib/auth";
import { emailEnabled } from "@/lib/email";

export const runtime = "nodejs";

/** Wrong passwords allowed per email address before it is locked for a while. */
const MAX_FAILURES = 10;
const LOCK_MS = 15 * 60_000;
/** Remembers browsers that signed in, so a stranger's guesses can't lock them out. */
const DEVICE_COOKIE = "ragline_device";
const DEVICE_MAX_AGE = 365 * 24 * 3600;

// Failed sign-ins per email, on this server. Stops password guessing on one
// account even when an attacker fakes a new IP address for every attempt.
// Browsers where the user signed in before count apart: guesses from elsewhere
// can lock the email for strangers, never for its owner's own browsers.
const cache = globalThis as typeof globalThis & {
  __signInFailures?: Map<string, { count: number; until: number }>;
};
const failures = (cache.__signInFailures ??= new Map());

/** The device cookie for an email: only this server can make it. */
function deviceToken(email: string): string {
  return createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "")
    .update(`device:${email}`)
    .digest("base64url");
}

function knownDevice(request: Request, email: string): boolean {
  const cookie = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${DEVICE_COOKIE}=`))
    ?.slice(DEVICE_COOKIE.length + 1);
  if (!cookie) return false;
  const a = Buffer.from(cookie);
  const b = Buffer.from(deviceToken(email));
  return a.length === b.length && timingSafeEqual(a, b);
}

async function emailOf(request: Request): Promise<string | undefined> {
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as { email?: unknown } | null;
  return typeof body?.email === "string" ? body.email.trim().toLowerCase() : undefined;
}

function tooMany(): Response {
  return Response.json(
    {
      code: "TOO_MANY_ATTEMPTS",
      message: emailEnabled
        ? "Too many wrong passwords for this email. Try again in 15 minutes, or reset your password."
        : "Too many wrong passwords for this email. Try again in 15 minutes.",
    },
    { status: 429 },
  );
}

async function handle(request: Request): Promise<Response> {
  await authReady();
  const signIn =
    request.method === "POST" && new URL(request.url).pathname.endsWith("/sign-in/email");
  const email = signIn ? await emailOf(request) : undefined;
  if (!email) return getAuth().handler(request);

  const key = knownDevice(request, email) ? `device:${email}` : email;
  const now = Date.now();
  const entry = failures.get(key);
  if (entry && entry.until <= now) failures.delete(key);
  else if (entry && entry.count >= MAX_FAILURES) return tooMany();

  const response = await getAuth().handler(request);
  if (response.status === 401) {
    failures.set(key, {
      count: (failures.get(key)?.count ?? 0) + 1,
      until: now + LOCK_MS,
    });
    if (failures.size > 10_000) {
      for (const [k, v] of failures) if (v.until <= now) failures.delete(k);
    }
    return response;
  }
  if (!response.ok) return response;

  // Signed in: remember this browser for this email.
  failures.delete(key);
  const headers = new Headers(response.headers);
  const https =
    new URL(request.url).protocol === "https:" || process.env.NODE_ENV === "production";
  headers.append(
    "Set-Cookie",
    `${DEVICE_COOKIE}=${deviceToken(email)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_MAX_AGE}${https ? "; Secure" : ""}`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Sign-up, sign-in, sign-out and sessions, handled by Better Auth. */
export const { GET, POST } = toNextJsHandler(handle);
