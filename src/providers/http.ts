import { RaglineError } from "../errors";

export interface RetryOptions {
  /** Retries after the first attempt, for 408, 409, 429, 5xx and network errors. */
  maxRetries: number;
  /** Time allowed until the response headers arrive, per attempt. */
  timeoutMs: number;
  /** Overridable for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Overridable for tests. */
  fetch?: typeof fetch;
}

const RETRYABLE = new Set([408, 409, 429]);
const MAX_DELAY_MS = 30_000;

function backoff(attempt: number): number {
  const base = Math.min(8_000, 500 * 2 ** attempt);
  return Math.round(base * (0.5 + Math.random() * 0.5));
}

/** Reads `Retry-After` (seconds or an HTTP date) or `retry-after-ms`. */
export function retryDelay(res: Response): number | undefined {
  const ms = Number(res.headers.get("retry-after-ms"));
  if (Number.isFinite(ms) && ms > 0) return Math.min(ms, MAX_DELAY_MS);
  const header = res.headers.get("retry-after");
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds))
    return Math.min(Math.max(seconds, 0) * 1000, MAX_DELAY_MS);
  const date = Date.parse(header);
  if (Number.isFinite(date))
    return Math.min(Math.max(date - Date.now(), 0), MAX_DELAY_MS);
  return undefined;
}

async function bodyText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 500);
  } catch {
    return "<no body>";
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * `fetch` with a timeout, retries with exponential backoff and jitter, and
 * errors that never contain secrets. Returns the response once it is OK.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  label: string,
  opts: RetryOptions,
): Promise<Response> {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;

  for (let attempt = 0; ; attempt++) {
    const canRetry = attempt < opts.maxRetries;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    let res: Response;
    try {
      res = await doFetch(url, { ...init, signal: controller.signal });
    } catch (err) {
      clearTimeout(timer);
      if (canRetry) {
        await sleep(backoff(attempt));
        continue;
      }
      const reason = controller.signal.aborted
        ? `timed out after ${opts.timeoutMs} ms`
        : `network error (${(err as Error).message})`;
      throw new RaglineError("PROVIDER_ERROR", `${label} failed: ${reason}`, {
        cause: err,
      });
    }
    // Headers arrived: a long streaming body is not cut off by the timeout.
    clearTimeout(timer);
    if (res.ok) return res;

    if (canRetry && (RETRYABLE.has(res.status) || res.status >= 500)) {
      await res.body?.cancel();
      await sleep(retryDelay(res) ?? backoff(attempt));
      continue;
    }
    throw new RaglineError(
      res.status === 429 ? "RATE_LIMITED" : "PROVIDER_ERROR",
      `${label} failed: ${res.status} ${await bodyText(res)}`,
      { status: res.status },
    );
  }
}
