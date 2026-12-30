import {
  ADMIN_COOKIE,
  adminEnabled,
  adminToken,
  checkSize,
  errorResponse,
  isAdminPassword,
  UserError,
} from "@/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Wrong passwords allowed per 10 minutes, on this server, before unlocking pauses. */
const MAX_FAILURES = 10;
const WINDOW_MS = 10 * 60_000;
const cache = globalThis as typeof globalThis & { __adminFailures?: number[] };

function cookie(request: Request, value: string, maxAge: number): string {
  const https =
    new URL(request.url).protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";
  return `${ADMIN_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${https ? "; Secure" : ""}`;
}

/** Unlocks upload and delete in this browser: POST { password }. */
export async function POST(request: Request): Promise<Response> {
  try {
    if (!adminEnabled) throw new UserError("There is no admin password.", 404);
    checkSize(request, 10_000);
    const now = Date.now();
    const failures = (cache.__adminFailures ?? []).filter((t) => now - t < WINDOW_MS);
    cache.__adminFailures = failures;
    if (failures.length >= MAX_FAILURES) {
      throw new UserError("Too many wrong passwords. Try again in a few minutes.", 429);
    }
    const body = (await request.json().catch(() => null)) as {
      password?: unknown;
    } | null;
    const password = typeof body?.password === "string" ? body.password : "";
    if (!isAdminPassword(password)) {
      failures.push(now);
      await new Promise((resolve) => setTimeout(resolve, 500));
      throw new UserError("Wrong password.", 401);
    }
    return new Response(null, {
      status: 204,
      headers: { "Set-Cookie": cookie(request, adminToken(password), 30 * 24 * 3600) },
    });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Locks upload and delete again in this browser. */
export async function DELETE(request: Request): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: { "Set-Cookie": cookie(request, "", 0) },
  });
}
