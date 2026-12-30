import { toNextJsHandler } from "better-auth/next-js";
import { authReady, getAuth } from "@/lib/auth";

export const runtime = "nodejs";

/** Sign-up, sign-in, sign-out and sessions, handled by Better Auth. */
export const { GET, POST } = toNextJsHandler(async (request: Request) => {
  await authReady();
  return getAuth().handler(request);
});
