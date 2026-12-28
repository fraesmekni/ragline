import { describe, expect, it } from "vitest";
import { openAI } from "../src/openai";

/** A fake fetch that records requests and answers with the given responses. */
function fakeFetch(...responses: Response[]) {
  const requests: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    requests.push({
      url,
      body: JSON.parse(init.body as string),
      headers: new Headers(init.headers),
    });
    const res = responses.shift();
    if (!res) throw new Error("unexpected request");
    return res;
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function sse(...events: string[]) {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        // Split mid-line on purpose, as the network does.
        const all = events.map((e) => `data: ${e}\n\n`).join("");
        controller.enqueue(enc.encode(all.slice(0, 10)));
        controller.enqueue(enc.encode(all.slice(10)));
        controller.close();
      },
    }),
  );
}

describe("openAI.embedder", () => {
  it("sends the model and key, and returns vectors in input order", async () => {
    const { fetch, requests } = fakeFetch(
      json({
        data: [
          { index: 1, embedding: [0, 1] },
          { index: 0, embedding: [1, 0] },
        ],
      }),
    );
    const embedder = openAI.embedder("text-embedding-3-small", {
      apiKey: "sk-test",
      fetch,
    });
    expect(embedder.id).toBe("openai:text-embedding-3-small");
    expect(await embedder.embed(["a", "b"])).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(requests[0].url).toBe("https://api.openai.com/v1/embeddings");
    expect(requests[0].body).toEqual({
      model: "text-embedding-3-small",
      input: ["a", "b"],
    });
    expect(requests[0].headers.get("authorization")).toBe("Bearer sk-test");
  });

  it("skips the request for an empty batch", async () => {
    const { fetch, requests } = fakeFetch();
    expect(await openAI.embedder(undefined, { apiKey: "k", fetch }).embed([])).toEqual(
      [],
    );
    expect(requests).toHaveLength(0);
  });

  it("rejects a response with the wrong number of vectors", async () => {
    const { fetch } = fakeFetch(json({ data: [] }));
    await expect(
      openAI.embedder(undefined, { apiKey: "k", fetch }).embed(["a"]),
    ).rejects.toThrow(/unexpected embeddings response/);
  });

  it("uses a custom base URL without a double slash", async () => {
    const { fetch, requests } = fakeFetch(json({ data: [{ index: 0, embedding: [1] }] }));
    await openAI
      .embedder("m", { apiKey: "k", baseURL: "http://localhost:1234/v1/", fetch })
      .embed(["a"]);
    expect(requests[0].url).toBe("http://localhost:1234/v1/embeddings");
  });

  it("requires an API key", () => {
    const saved = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      expect(() => openAI.embedder()).toThrow(/OPENAI_API_KEY/);
    } finally {
      if (saved !== undefined) process.env.OPENAI_API_KEY = saved;
    }
  });
});

describe("openAI.chat", () => {
  const messages = [{ role: "user" as const, content: "hi" }];

  it("caps output tokens by default and passes temperature", async () => {
    const { fetch, requests } = fakeFetch(
      json({ choices: [{ message: { content: "hello" } }] }),
      json({ choices: [{ message: { content: "again" } }] }),
    );
    expect(
      await openAI.chat("gpt-4o-mini", { apiKey: "k", fetch }).generate(messages),
    ).toBe("hello");
    expect(requests[0].body).toEqual({
      model: "gpt-4o-mini",
      messages,
      max_completion_tokens: 1024,
    });
    await openAI
      .chat("gpt-4o-mini", { apiKey: "k", fetch, maxOutputTokens: 50, temperature: 0 })
      .generate(messages);
    expect(requests[1].body).toMatchObject({ max_completion_tokens: 50, temperature: 0 });
  });

  it("returns an empty string when there is no content", async () => {
    const { fetch } = fakeFetch(json({ choices: [] }));
    expect(await openAI.chat(undefined, { apiKey: "k", fetch }).generate(messages)).toBe(
      "",
    );
  });

  it("streams tokens across chunk boundaries and skips junk lines", async () => {
    const { fetch, requests } = fakeFetch(
      sse(
        '{"choices":[{"delta":{"content":"Hel"}}]}',
        '{"choices":[{"delta":{}}]}',
        "not json",
        '{"choices":[{"delta":{"content":"lo"}}]}',
        "[DONE]",
        '{"choices":[{"delta":{"content":"ignored"}}]}',
      ),
    );
    let out = "";
    for await (const t of openAI.chat(undefined, { apiKey: "k", fetch }).stream(messages))
      out += t;
    expect(out).toBe("Hello");
    expect(requests[0].body).toMatchObject({ stream: true });
  });

  it("redacts secrets from provider errors", async () => {
    const { fetch } = fakeFetch(
      json(
        { error: { message: "Incorrect API key provided: sk-proj-real12345678" } },
        401,
      ),
    );
    const err = await openAI
      .chat(undefined, { apiKey: "k", fetch, maxRetries: 0 })
      .generate(messages)
      .catch((e) => e);
    expect(err.code).toBe("PROVIDER_ERROR");
    expect(err.message).not.toContain("real12345678");
  });
});
