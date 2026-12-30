import {
  access,
  adminEnabled,
  describeError,
  hybrid,
  missingEnv,
  ragFor,
  readOnly,
  rerank,
  setup,
} from "@/lib/server";
import type { Status } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether the app can answer, and how it is set up. Also warms up the pipeline. */
export async function GET(request: Request): Promise<Response> {
  const base = {
    missing: missingEnv(),
    setup,
    hybrid,
    rerank,
    readOnly,
    admin: adminEnabled,
    ...access(request),
  };
  try {
    await ragFor();
    return Response.json({ ...base, ready: true } satisfies Status);
  } catch (err) {
    return Response.json({
      ...base,
      ready: false,
      error: describeError(err).message,
    } satisfies Status);
  }
}
