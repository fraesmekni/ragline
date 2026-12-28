import { describe, expect, it } from "vitest";
import { RaglineError, redactSecrets } from "../src/errors";
import { estimateTokens, mapWithConcurrency, RateLimiter } from "../src/guards";

describe("RateLimiter", () => {
  it("allows up to the limit per window, then fails fast", () => {
    let now = 0;
    const limiter = new RateLimiter(2, 1000, () => now);
    limiter.take("queries");
    limiter.take("queries");
    expect(() => limiter.take("queries")).toThrow(
      /Too many queries: the limit is 2 per 1 s/,
    );
    now = 1000;
    expect(() => limiter.take("queries")).not.toThrow();
  });

  it("throws a RaglineError with the RATE_LIMITED code", () => {
    const limiter = new RateLimiter(0);
    try {
      limiter.take("queries");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(RaglineError);
      expect((err as RaglineError).code).toBe("RATE_LIMITED");
    }
  });

  it("can be turned off with Infinity", () => {
    const limiter = new RateLimiter(Infinity);
    for (let i = 0; i < 10_000; i++) limiter.take("x");
  });
});

describe("mapWithConcurrency", () => {
  it("keeps the order and never runs more than the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapWithConcurrency([5, 1, 4, 2, 3, 0], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, n));
      running--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30, 0]);
    expect(peak).toBe(2);
  });

  it("handles an empty list and stops on the first error", async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([]);
    await expect(
      mapWithConcurrency([1, 2], 2, async (n) => {
        if (n === 2) throw new Error("boom");
        return n;
      }),
    ).rejects.toThrow("boom");
  });
});

describe("estimateTokens", () => {
  it("counts about four characters per token", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
  });
});

describe("redactSecrets", () => {
  it("masks API keys, bearer tokens and connection-string passwords", () => {
    expect(redactSecrets("Incorrect API key provided: sk-proj-AbC123xyz789")).toBe(
      "Incorrect API key provided: sk-***",
    );
    expect(redactSecrets("Authorization: Bearer abcdefgh12345678")).toBe(
      "Authorization: Bearer ***",
    );
    expect(redactSecrets("mongodb+srv://user:p4ss@cluster0.x.mongodb.net/db")).toBe(
      "mongodb+srv://***:***@cluster0.x.mongodb.net/db",
    );
  });

  it("leaves ordinary text alone", () => {
    const text = "Rate limit reached for gpt-4o-mini in organization org-1 on tokens";
    expect(redactSecrets(text)).toBe(text);
  });

  it("is applied to every RaglineError message", () => {
    const err = new RaglineError("PROVIDER_ERROR", "bad key sk-abcdefghijkl", {
      status: 401,
    });
    expect(err.message).toBe("bad key sk-***");
    expect(err.status).toBe(401);
    expect(err.name).toBe("RaglineError");
  });
});
