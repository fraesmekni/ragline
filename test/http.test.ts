import { describe, expect, it } from "vitest";
import { RaglineError } from "../src/errors";
import { fetchWithRetry, retryDelay } from "../src/providers/http";

/** A fake fetch that answers from a script of responses (or errors to throw). */
function scripted(steps: (Response | Error)[]) {
  const calls: RequestInit[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    calls.push(init);
    const step = steps.shift();
    if (!step) throw new Error("no more steps");
    if (step instanceof Error) throw step;
    return step;
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const delays: number[] = [];
const sleep = async (ms: number) => {
  delays.push(ms);
};
const opts = (fetch: typeof globalThis.fetch, maxRetries = 3) => ({
  maxRetries,
  timeoutMs: 1000,
  fetch,
  sleep,
});

describe("fetchWithRetry", () => {
  it("returns the first OK response", async () => {
    const { fetch } = scripted([new Response("ok")]);
    const res = await fetchWithRetry("u", {}, "Test", opts(fetch));
    expect(await res.text()).toBe("ok");
  });

  it("retries 429 and 5xx, honoring Retry-After", async () => {
    delays.length = 0;
    const { fetch, calls } = scripted([
      new Response("slow down", { status: 429, headers: { "retry-after": "2" } }),
      new Response("oops", { status: 503 }),
      new Response("ok"),
    ]);
    const res = await fetchWithRetry("u", {}, "Test", opts(fetch));
    expect(await res.text()).toBe("ok");
    expect(calls).toHaveLength(3);
    expect(delays[0]).toBe(2000);
    expect(delays[1]).toBeGreaterThan(0);
  });

  it("retries network errors", async () => {
    const { fetch } = scripted([new TypeError("fetch failed"), new Response("ok")]);
    expect(await (await fetchWithRetry("u", {}, "Test", opts(fetch))).text()).toBe("ok");
  });

  it("does not retry client errors, and redacts the body", async () => {
    const { fetch, calls } = scripted([
      new Response('{"error":"Incorrect API key provided: sk-proj-secret12345"}', {
        status: 401,
      }),
    ]);
    const err = await fetchWithRetry("u", {}, "Test", opts(fetch)).catch((e) => e);
    expect(calls).toHaveLength(1);
    expect(err).toBeInstanceOf(RaglineError);
    expect(err.code).toBe("PROVIDER_ERROR");
    expect(err.status).toBe(401);
    expect(err.message).toContain("Test failed: 401");
    expect(err.message).toContain("sk-***");
    expect(err.message).not.toContain("secret12345");
  });

  it("gives up after maxRetries with RATE_LIMITED for 429", async () => {
    const { fetch, calls } = scripted([
      new Response("", { status: 429 }),
      new Response("", { status: 429 }),
    ]);
    const err = await fetchWithRetry("u", {}, "Test", opts(fetch, 1)).catch((e) => e);
    expect(calls).toHaveLength(2);
    expect(err.code).toBe("RATE_LIMITED");
  });

  it("reports a network failure after the last retry", async () => {
    const { fetch } = scripted([new TypeError("fetch failed")]);
    await expect(fetchWithRetry("u", {}, "Test", opts(fetch, 0))).rejects.toThrow(
      /Test failed: network error \(fetch failed\)/,
    );
  });

  it("times out when the server does not answer", async () => {
    const hanging = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as unknown as typeof globalThis.fetch;
    await expect(
      fetchWithRetry("u", {}, "Test", {
        maxRetries: 0,
        timeoutMs: 10,
        fetch: hanging,
        sleep,
      }),
    ).rejects.toThrow(/timed out after 10 ms/);
  });
});

describe("retryDelay", () => {
  const res = (headers: Record<string, string>) =>
    new Response("", { status: 429, headers });

  it("reads retry-after-ms, Retry-After seconds and dates, capped at 30 s", () => {
    expect(retryDelay(res({ "retry-after-ms": "250" }))).toBe(250);
    expect(retryDelay(res({ "retry-after": "3" }))).toBe(3000);
    expect(retryDelay(res({ "retry-after": "999" }))).toBe(30_000);
    const soon = new Date(Date.now() + 5000).toUTCString();
    expect(retryDelay(res({ "retry-after": soon }))).toBeGreaterThan(3000);
    expect(retryDelay(res({}))).toBeUndefined();
    expect(retryDelay(res({ "retry-after": "soon" }))).toBeUndefined();
  });
});
