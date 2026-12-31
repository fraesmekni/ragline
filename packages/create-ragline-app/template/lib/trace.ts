import { formatTrace, type QueryTrace } from "@faresmekni/ragline";

/**
 * Prints one line per question in the terminal: the time of each step, the
 * sources, the tokens and the cost. On in development. In production, set
 * RAGLINE_TRACE=true to keep it (the line contains the user's question, so
 * treat your logs as private), or RAGLINE_TRACE=false to turn it off anywhere.
 */
export function logTrace(trace: QueryTrace): void {
  const setting = process.env.RAGLINE_TRACE;
  if (setting === "false") return;
  if (process.env.NODE_ENV === "production" && setting !== "true") return;
  console.log(`[ragline] ${formatTrace(trace)}`);
}
