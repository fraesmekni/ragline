import { RaglineError } from "./errors";

/**
 * Allows at most `limit` calls per rolling window. Calls over the limit fail
 * at once with a RATE_LIMITED error instead of waiting, so a runaway loop or
 * an abusive client stops quickly instead of running up a bill.
 */
export class RateLimiter {
  private readonly calls: number[] = [];

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  take(what: string): void {
    if (this.limit === Infinity) return;
    const t = this.now();
    while (this.calls.length > 0 && this.calls[0] <= t - this.windowMs)
      this.calls.shift();
    if (this.calls.length >= this.limit) {
      throw new RaglineError(
        "RATE_LIMITED",
        `Too many ${what}: the limit is ${this.limit} per ${this.windowMs / 1000} s.`,
      );
    }
    this.calls.push(t);
  }
}

/**
 * A rough token count (about 4 characters per token for English). Used only
 * for budgets, where a fast estimate is enough.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Like `Promise.all(items.map(fn))`, but with at most `limit` calls running at once. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
