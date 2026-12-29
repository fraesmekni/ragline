import { afterEach, describe, expect, it } from "vitest";
import { RaglineError } from "../src/errors";
import { ollama } from "../src/ollama";
import { isGpuCrash, normalizeHost } from "../src/providers/ollama";

/** A fake fetch that records requests and answers with the given responses. */
function fakeFetch(...responses: (Response | Error)[]) {
  const requests: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    requests.push({
      url,
      body: JSON.parse(init.body as string),
      headers: new Headers(init.headers),
    });
    const res = responses.shift();
    if (!res) throw new Error("unexpected request");
    if (res instanceof Error) throw res;
    return res;
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Ollama's streaming format: one JSON object per line, split mid-line on purpose. */
function ndjson(...chunks: unknown[]) {
  const enc = new TextEncoder();
  const all = chunks.map((c) => `${JSON.stringify(c)}\n`).join("");
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(enc.encode(all.slice(0, 7)));
        controller.enqueue(enc.encode(all.slice(7)));
        controller.close();
      },
    }),
  );
}

const noRetry = { maxRetries: 0 };

describe("ollama.embedder", () => {
  it("embeds a batch through /api/embed", async () => {
    const { fetch, requests } = fakeFetch(json({ embeddings: [[0.1], [0.2]] }));
    const embedder = ollama.embedder("nomic-embed-text", { fetch });
    expect(await embedder.embed(["a", "b"])).toEqual([[0.1], [0.2]]);
    expect(embedder.id).toBe("ollama:nomic-embed-text");
    expect(requests[0].url).toBe("http://localhost:11434/api/embed");
    expect(requests[0].body).toEqual({ model: "nomic-embed-text", input: ["a", "b"] });
  });

  it("skips the request for an empty batch", async () => {
    const { fetch, requests } = fakeFetch();
    expect(await ollama.embedder("m", { fetch }).embed([])).toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it("rejects a response with the wrong number of vectors", async () => {
    const { fetch } = fakeFetch(json({ embeddings: [[0.1]] }));
    await expect(
      ollama.embedder("llama3.2", { fetch }).embed(["a", "b"]),
    ).rejects.toThrow(/embedding model/);
  });

  it("tells you to pull a missing model", async () => {
    const { fetch } = fakeFetch(
      json({ error: 'model "nomic-embed-text" not found' }, 404),
    );
    await expect(
      ollama.embedder("nomic-embed-text", { fetch, ...noRetry }).embed(["a"]),
    ).rejects.toThrow(/ollama pull nomic-embed-text/);
  });

  it("tells you to start Ollama when it is not running", async () => {
    const { fetch } = fakeFetch(new TypeError("fetch failed"));
    const err = await ollama
      .embedder("m", { fetch, ...noRetry })
      .embed(["a"])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RaglineError);
    expect((err as RaglineError).code).toBe("PROVIDER_ERROR");
    expect((err as Error).message).toMatch(
      /Is Ollama running at http:\/\/localhost:11434\?/,
    );
  });

  it("keeps other errors as they are", async () => {
    const { fetch } = fakeFetch(json({ error: "bad request" }, 400));
    const err = await ollama
      .embedder("m", { fetch, ...noRetry })
      .embed(["a"])
      .catch((e: unknown) => e);
    expect((err as RaglineError).status).toBe(400);
    expect((err as Error).message).not.toMatch(/ollama pull|Is Ollama running/);
  });
});

describe("ollama.chat", () => {
  it("generates an answer with the output cap and options", async () => {
    const { fetch, requests } = fakeFetch(json({ message: { content: "Hello" } }));
    const llm = ollama.chat("llama3.2", {
      fetch,
      maxOutputTokens: 200,
      temperature: 0.1,
      contextLength: 8192,
      keepAlive: "10m",
    });
    expect(await llm.generate([{ role: "user", content: "hi" }])).toBe("Hello");
    expect(requests[0].url).toBe("http://localhost:11434/api/chat");
    expect(requests[0].body).toEqual({
      model: "llama3.2",
      messages: [{ role: "user", content: "hi" }],
      stream: false,
      options: { num_predict: 200, temperature: 0.1, num_ctx: 8192 },
      keep_alive: "10m",
    });
  });

  it("caps answers at 1024 tokens by default", async () => {
    const { fetch, requests } = fakeFetch(json({ message: { content: "" } }));
    expect(await ollama.chat("m", { fetch }).generate([])).toBe("");
    expect(requests[0].body.options).toEqual({ num_predict: 1024 });
  });

  it("reports an error in the response body", async () => {
    const { fetch } = fakeFetch(json({ error: "out of memory" }));
    await expect(ollama.chat("m", { fetch }).generate([])).rejects.toThrow(
      /Ollama: out of memory/,
    );
  });

  it("streams tokens from JSON lines", async () => {
    const { fetch, requests } = fakeFetch(
      ndjson(
        { message: { content: "Hel" }, done: false },
        { message: { content: "lo" }, done: false },
        { message: { content: "" }, done: true },
      ),
    );
    const tokens: string[] = [];
    for await (const t of ollama.chat("m", { fetch }).stream([])) tokens.push(t);
    expect(tokens).toEqual(["Hel", "lo"]);
    expect(requests[0].body.stream).toBe(true);
  });

  it("stops at a stream error", async () => {
    const { fetch } = fakeFetch(
      ndjson({ message: { content: "a" } }, { error: "model crashed" }),
    );
    const tokens: string[] = [];
    await expect(async () => {
      for await (const t of ollama.chat("m", { fetch }).stream([])) tokens.push(t);
    }).rejects.toThrow(/model crashed/);
    expect(tokens).toEqual(["a"]);
  });

  it("ignores blank and broken lines", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        c.enqueue(enc.encode('\n{oops\n{"message":{"content":"ok"},"done":true}\n'));
        c.close();
      },
    });
    const { fetch } = fakeFetch(new Response(body));
    const tokens: string[] = [];
    for await (const t of ollama.chat("m", { fetch }).stream([])) tokens.push(t);
    expect(tokens).toEqual(["ok"]);
  });

  it("sends custom headers, for a server behind a proxy", async () => {
    const { fetch, requests } = fakeFetch(json({ message: { content: "x" } }));
    await ollama
      .chat("m", { fetch, headers: { Authorization: "Bearer secret-token-123" } })
      .generate([]);
    expect(requests[0].headers.get("authorization")).toBe("Bearer secret-token-123");
  });
});

describe("Ollama host", () => {
  const saved = process.env.OLLAMA_HOST;
  afterEach(() => {
    if (saved === undefined) delete process.env.OLLAMA_HOST;
    else process.env.OLLAMA_HOST = saved;
  });

  it("reads OLLAMA_HOST, and an explicit host wins", async () => {
    process.env.OLLAMA_HOST = "gpu-box:11434";
    const a = fakeFetch(json({ embeddings: [[1]] }));
    await ollama.embedder("m", { fetch: a.fetch }).embed(["x"]);
    expect(a.requests[0].url).toBe("http://gpu-box:11434/api/embed");

    const b = fakeFetch(json({ embeddings: [[1]] }));
    await ollama
      .embedder("m", { fetch: b.fetch, host: "https://ollama.example.com/" })
      .embed(["x"]);
    expect(b.requests[0].url).toBe("https://ollama.example.com/api/embed");
  });

  it.each([
    ["localhost:11434", "http://localhost:11434"],
    ["0.0.0.0:11434", "http://127.0.0.1:11434"],
    ["http://0.0.0.0", "http://127.0.0.1"],
    ["  http://host:1/ ", "http://host:1"],
    ["https://h.example.com", "https://h.example.com"],
  ])("normalizes %j", (input, expected) => {
    expect(normalizeHost(input)).toBe(expected);
  });
});

describe("ollama CPU fallback", () => {
  const crash = () =>
    json(
      {
        error:
          "llama-server process has terminated: exit status 0xc0000005: The instruction referenced memory.",
      },
      500,
    );

  it("retries on the CPU after a GPU crash, then stays on the CPU", async () => {
    const { fetch, requests } = fakeFetch(
      crash(),
      json({ embeddings: [[0.1]] }),
      json({ embeddings: [[0.2]] }),
    );
    const warnings: Error[] = [];
    const embedder = ollama.embedder("nomic-embed-text", {
      fetch,
      ...noRetry,
      onCpuFallback: (err) => warnings.push(err),
    });
    expect(await embedder.embed(["a"])).toEqual([[0.1]]);
    expect(await embedder.embed(["b"])).toEqual([[0.2]]);
    expect(requests[0].body.options).toBeUndefined();
    expect(requests[1].body.options).toEqual({ num_gpu: 0 });
    expect(requests[2].body.options).toEqual({ num_gpu: 0 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toMatch(/0xc0000005/);
  });

  it("falls back for chat too, keeping the other options", async () => {
    const { fetch, requests } = fakeFetch(
      crash(),
      json({ message: { content: "hi" }, done: true }),
    );
    const llm = ollama.chat("llama3.2", {
      fetch,
      ...noRetry,
      contextLength: 8192,
      onCpuFallback: () => {},
    });
    expect(await llm.generate([{ role: "user", content: "q" }])).toBe("hi");
    expect(requests[1].body.options).toEqual({
      num_gpu: 0,
      num_predict: 1024,
      num_ctx: 8192,
    });
  });

  it("uses the CPU from the start with gpu: false", async () => {
    const { fetch, requests } = fakeFetch(json({ embeddings: [[0.1]] }));
    await ollama.embedder("m", { fetch, gpu: false }).embed(["a"]);
    expect(requests[0].body.options).toEqual({ num_gpu: 0 });
  });

  it("does not fall back with cpuFallback: false", async () => {
    const { fetch, requests } = fakeFetch(crash());
    await expect(
      ollama.embedder("m", { fetch, ...noRetry, cpuFallback: false }).embed(["a"]),
    ).rejects.toThrow(/0xc0000005/);
    expect(requests).toHaveLength(1);
  });

  it("does not fall back for other errors", async () => {
    const { fetch, requests } = fakeFetch(json({ error: "bad request" }, 400));
    await expect(
      ollama.embedder("m", { fetch, ...noRetry, onCpuFallback: () => {} }).embed(["a"]),
    ).rejects.toThrow(/bad request/);
    expect(requests).toHaveLength(1);
  });

  it("reports the CPU error if the CPU fails too", async () => {
    const { fetch } = fakeFetch(crash(), json({ error: "out of disk" }, 500));
    await expect(
      ollama.embedder("m", { fetch, ...noRetry, onCpuFallback: () => {} }).embed(["a"]),
    ).rejects.toThrow(/out of disk/);
  });

  it("recognizes runner crashes, not other errors", () => {
    const err = (msg: string, status?: number) =>
      new RaglineError("PROVIDER_ERROR", msg, { status });
    expect(isGpuCrash(err("500 llama runner process has terminated", 500))).toBe(true);
    expect(isGpuCrash(err("500 CUDA error: out of memory", 500))).toBe(true);
    expect(isGpuCrash(err("500 something else", 500))).toBe(false);
    expect(isGpuCrash(err("CUDA error", 400))).toBe(false);
    expect(isGpuCrash(new Error("llama runner process has terminated"))).toBe(false);
  });
});
