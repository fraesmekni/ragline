import { describe, expect, it } from "vitest";
import { createRAG, RaglineError } from "../src/index";
import { memoryStore } from "../src/memory";
import type { Embedder, LLM, VectorStore } from "../src/types";

/** A fake embedder that counts the texts it is asked to embed. */
function countingEmbedder(id: string | undefined = "fake:v1") {
  const seen: string[] = [];
  const embedder: Embedder = {
    id,
    async embed(texts) {
      seen.push(...texts);
      return texts.map((t) => [t.length, t.includes("cat") ? 1 : 0, 1]);
    },
  };
  return { embedder, seen };
}

const llm: LLM = {
  generate: async () => "ok",
  async *stream() {
    yield "ok";
  },
};
const lines = { chunk: (t: string) => t.split("\n").filter(Boolean) };

describe("embedding cache", () => {
  it("re-ingesting unchanged text costs nothing", async () => {
    const { embedder, seen } = countingEmbedder();
    const rag = createRAG({ embedder, store: memoryStore(), llm, chunker: lines });
    const first = await rag.ingest({ text: "cats\ndogs\nfish", docId: "pets" });
    expect(first).toMatchObject({ chunks: 3, embedded: 3, reused: 0 });

    const again = await rag.ingest({ text: "cats\ndogs\nfish", docId: "pets" });
    expect(again).toMatchObject({ chunks: 3, embedded: 0, reused: 3 });

    const edited = await rag.ingest({ text: "cats\ndogs\nbirds", docId: "pets" });
    expect(edited).toMatchObject({ chunks: 3, embedded: 1, reused: 2 });
    expect(seen).toEqual(["cats", "dogs", "fish", "birds"]);
  });

  it("embeds duplicate chunks in one ingest only once", async () => {
    const { embedder, seen } = countingEmbedder(undefined); // works even without an id
    const rag = createRAG({ embedder, store: memoryStore(), llm, chunker: lines });
    const result = await rag.ingest({ text: "same\nsame\nother" });
    expect(result).toMatchObject({ chunks: 3, embedded: 2, reused: 1 });
    expect(seen).toEqual(["same", "other"]);
  });

  it("does not reuse embeddings from another model", async () => {
    const store = memoryStore();
    const v1 = countingEmbedder("fake:v1");
    const v2 = countingEmbedder("fake:v2");
    await createRAG({ embedder: v1.embedder, store, llm }).ingest({
      text: "cats",
      docId: "a",
    });
    const r = await createRAG({ embedder: v2.embedder, store, llm }).ingest({
      text: "cats",
      docId: "b",
    });
    expect(r.embedded).toBe(1);
  });

  it("does not share embeddings across tenants", async () => {
    const store = memoryStore();
    const { embedder } = countingEmbedder();
    await createRAG({ embedder, store, llm, tenantId: "a" }).ingest({ text: "cats" });
    const r = await createRAG({ embedder, store, llm, tenantId: "b" }).ingest({
      text: "cats",
    });
    expect(r.embedded).toBe(1);
  });

  it("still works with a store that has no cache", async () => {
    const inner = memoryStore();
    const store: VectorStore = {
      add: (c) => inner.add(c),
      search: (e, k, s) => inner.search(e, k, s),
      deleteDocument: (d, s) => inner.deleteDocument(d, s),
    };
    const { embedder } = countingEmbedder();
    const rag = createRAG({ embedder, store, llm });
    await rag.ingest({ text: "cats" });
    expect((await rag.ingest({ text: "cats" })).embedded).toBe(1);
  });
});

describe("parallel embedding", () => {
  it("runs at most embedConcurrency requests at once and keeps the order", async () => {
    let running = 0;
    let peak = 0;
    const embedder: Embedder = {
      async embed(texts) {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return texts.map((t) => [Number(t.slice(1)), 1]);
      },
    };
    const store = memoryStore();
    const rag = createRAG({
      embedder,
      store,
      llm,
      chunker: lines,
      embedBatchSize: 2,
      embedConcurrency: 3,
    });
    const text = Array.from({ length: 20 }, (_, i) => `n${i}`).join("\n");
    await rag.ingest({ text, docId: "nums" });
    expect(peak).toBe(3);
    const results = await store.search([19, 1], 20, { tenantId: "default" });
    for (const r of results) expect(r.embedding?.[0]).toBe(Number(r.text.slice(1)));
  });
});

describe("limits", () => {
  const base = () => ({
    embedder: countingEmbedder().embedder,
    store: memoryStore(),
    llm,
  });

  async function code(promise: Promise<unknown>): Promise<string | undefined> {
    try {
      await promise;
      return undefined;
    } catch (err) {
      expect(err).toBeInstanceOf(RaglineError);
      return (err as RaglineError).code;
    }
  }

  it("limits queries per minute", async () => {
    const rag = createRAG({ ...base(), limits: { maxQueriesPerMinute: 2 } });
    await rag.query("a");
    await rag.query("b");
    expect(await code(rag.query("c"))).toBe("RATE_LIMITED");
  });

  it("rejects over-long questions before calling any provider", async () => {
    const { embedder, seen } = countingEmbedder();
    const rag = createRAG({
      embedder,
      store: memoryStore(),
      llm,
      limits: { maxQuestionLength: 5 },
    });
    expect(await code(rag.query("too long"))).toBe("LIMIT_EXCEEDED");
    expect(seen).toEqual([]);
  });

  it("rejects over-long raw text", async () => {
    const rag = createRAG({ ...base(), limits: { maxTextLength: 3 } });
    expect(await code(rag.ingest({ text: "abcd" }))).toBe("LIMIT_EXCEEDED");
  });

  it("caps chunks per ingest", async () => {
    const rag = createRAG({
      ...base(),
      chunker: lines,
      limits: { maxChunksPerIngest: 2 },
    });
    expect(await code(rag.ingest({ text: "a\nb\nc" }))).toBe("LIMIT_EXCEEDED");
  });

  it("caps the embedding budget, counting only text that needs embedding", async () => {
    const { embedder, seen } = countingEmbedder();
    const store = memoryStore();
    const big = "x".repeat(40); // about 10 tokens
    await createRAG({ embedder, store, llm }).ingest({ text: big, docId: "d" });

    const tight = createRAG({
      embedder,
      store,
      llm,
      limits: { maxEmbeddingTokensPerIngest: 5 },
    });
    // Cached: no tokens needed, so it passes.
    expect((await tight.ingest({ text: big, docId: "d" })).embedded).toBe(0);
    // New text over budget: rejected before calling the embedder.
    expect(await code(tight.ingest({ text: "y".repeat(40) }))).toBe("LIMIT_EXCEEDED");
    expect(seen).toHaveLength(1);
  });

  it("validates limit and concurrency settings", () => {
    expect(() => createRAG({ ...base(), limits: { maxQuestionLength: 0 } })).toThrow(
      /maxQuestionLength/,
    );
    expect(() => createRAG({ ...base(), embedConcurrency: 0 })).toThrow(
      /embedConcurrency/,
    );
    expect(() =>
      createRAG({ ...base(), limits: { maxQueriesPerMinute: Infinity } }),
    ).not.toThrow();
  });
});
