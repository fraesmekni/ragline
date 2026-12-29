import { describe, expect, it } from "vitest";
import { createRAG, REWRITE_PROMPT } from "../src/index";
import { memoryStore } from "../src/memory";
import type { ChatMessage, Embedder, LLM, SearchResult, VectorStore } from "../src/types";

/** Encodes a few keywords, so similarity is predictable. */
const embedder: Embedder = {
  async embed(texts) {
    return texts.map((t) => {
      const l = t.toLowerCase();
      return [
        l.includes("tent") ? 1 : 0,
        l.includes("boot") ? 1 : 0,
        l.includes("price") ? 1 : 0,
      ];
    });
  },
};

/** Answers rewrite requests with `rewriteTo`, and records every call. */
function fakeLLM(rewriteTo = "What is the price of the Alpine tent?") {
  const calls: ChatMessage[][] = [];
  const llm: LLM = {
    async generate(messages) {
      calls.push(messages);
      return messages[0].content === REWRITE_PROMPT ? rewriteTo : "answer";
    },
    async *stream(messages) {
      calls.push(messages);
      yield "answer";
    },
  };
  return { llm, calls };
}

async function setup(rewriteTo?: string, config: { minScore?: number } = {}) {
  const { llm, calls } = fakeLLM(rewriteTo);
  const rag = createRAG({ embedder, store: memoryStore(), llm, ...config });
  await rag.ingest([
    {
      docId: "alpine",
      text: "Alpine tent. Price $349.",
      metadata: { category: "tents" },
    },
    { docId: "trail", text: "Trail boots. Price $129.", metadata: { category: "boots" } },
    { docId: "faq", text: "Opening hours are 9 to 5.", metadata: { category: "faq" } },
  ]);
  return { rag, calls };
}

describe("query: minScore", () => {
  it("drops results below the threshold", async () => {
    const { rag } = await setup();
    const all = await rag.query("tent", { topK: 3 });
    expect(all.sources.map((s) => s.docId)).toContain("faq");

    const relevant = await rag.query("tent", { topK: 3, minScore: 0.8 });
    expect(relevant.sources.map((s) => s.docId)).toEqual(["alpine"]);
  });

  it("uses the pipeline default, overridable per call", async () => {
    const { rag } = await setup(undefined, { minScore: 0.99 });
    expect((await rag.query("tent", { topK: 3 })).sources).toHaveLength(0);
    expect((await rag.query("tent", { topK: 3, minScore: 0 })).sources).toHaveLength(3);
  });

  it("rejects values outside 0 to 1", async () => {
    const { rag } = await setup();
    await expect(rag.query("tent", { minScore: 1.5 })).rejects.toThrow(/between 0 and 1/);
    await expect(rag.query("tent", { minScore: NaN })).rejects.toThrow(/between 0 and 1/);
    expect(() =>
      createRAG({ embedder, store: memoryStore(), llm: fakeLLM().llm, minScore: -1 }),
    ).toThrow(/between 0 and 1/);
  });
});

describe("query: maxScoreGap", () => {
  // Query "tent price": alpine has both words (score 1), trail only "price"
  // (0.75), faq neither (0).
  it("drops results far below the best match", async () => {
    const { rag } = await setup();
    const all = await rag.query("tent price", { topK: 3 });
    expect(all.sources.map((s) => s.docId)).toEqual(["alpine", "trail", "faq"]);

    const close = await rag.query("tent price", { topK: 3, maxScoreGap: 0.3 });
    expect(close.sources.map((s) => s.docId)).toEqual(["alpine", "trail"]);

    const best = await rag.query("tent price", { topK: 3, maxScoreGap: 0.2 });
    expect(best.sources.map((s) => s.docId)).toEqual(["alpine"]);
  });

  it("applies after minScore and filters, and handles no results", async () => {
    const { rag } = await setup();
    const { sources } = await rag.query("tent price", {
      topK: 3,
      filter: { category: ["boots", "faq"] },
      maxScoreGap: 0.2,
    });
    expect(sources.map((s) => s.docId)).toEqual(["trail"]);
    const none = await rag.query("tent", { minScore: 1, maxScoreGap: 0 });
    expect(none.sources).toEqual([]);
  });

  it("validates the value", async () => {
    const { rag } = await setup();
    await expect(rag.query("tent", { maxScoreGap: 2 })).rejects.toThrow(
      /maxScoreGap must be between 0 and 1/,
    );
  });
});

describe("query: filter", () => {
  it("only searches matching chunks", async () => {
    const { rag } = await setup();
    const { sources } = await rag.query("price", {
      topK: 3,
      filter: { category: "boots" },
    });
    expect(sources.map((s) => s.docId)).toEqual(["trail"]);
  });

  it("accepts a list of values", async () => {
    const { rag } = await setup();
    const { sources } = await rag.query("price", {
      topK: 3,
      filter: { category: ["boots", "tents"] },
    });
    expect(sources.map((s) => s.docId).sort()).toEqual(["alpine", "trail"]);
  });

  it("rejects unsafe filters before searching", async () => {
    const { rag } = await setup();
    await expect(
      rag.query("price", { filter: { $where: "1" } as Record<string, string> }),
    ).rejects.toThrow(/Invalid filter field/);
  });

  it("drops results from a store that ignores the filter", async () => {
    const leaky: VectorStore = {
      async add() {},
      async deleteDocument() {},
      async search(): Promise<SearchResult[]> {
        return [
          {
            id: "1",
            docId: "a",
            text: "a",
            tenantId: "default",
            score: 1,
            metadata: { k: "x" },
          },
          {
            id: "2",
            docId: "b",
            text: "b",
            tenantId: "default",
            score: 1,
            metadata: { k: "y" },
          },
        ];
      },
    };
    const rag = createRAG({ embedder, store: leaky, llm: fakeLLM().llm });
    const { sources } = await rag.query("q", { filter: { k: "x" } });
    expect(sources.map((s) => s.docId)).toEqual(["a"]);
  });
});

describe("query: history", () => {
  const history = [
    { role: "user" as const, content: "Do you sell a tent for winter?" },
    { role: "assistant" as const, content: "Yes, the Alpine tent." },
  ];

  it("rewrites a follow-up before searching, and answers with the conversation", async () => {
    const { rag, calls } = await setup();
    const { sources } = await rag.query("How much is it?", { history, topK: 1 });

    // 1st call: the rewrite, with the conversation fenced as data.
    expect(calls[0][0].content).toBe(REWRITE_PROMPT);
    expect(calls[0][1].content).toContain("<conversation>");
    expect(calls[0][1].content).toContain("Follow-up question: How much is it?");
    // The search used the rewritten question ("tent" + "price").
    expect(sources[0].docId).toBe("alpine");
    // 2nd call: system, the two history turns, then the original question.
    const answer = calls[1];
    expect(answer.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(answer[3].content).toContain("Question: How much is it?");
  });

  it("can skip the rewrite", async () => {
    const { rag, calls } = await setup();
    await rag.query("How much is it?", { history, rewriteQuestion: false });
    expect(calls).toHaveLength(1);
  });

  it("does not rewrite without history", async () => {
    const { rag, calls } = await setup();
    await rag.query("tent price", { history: [] });
    expect(calls).toHaveLength(1);
  });

  it("falls back to the original question when the rewrite is unusable", async () => {
    const { rag } = await setup("   ");
    const { sources } = await rag.query("boot", { history, topK: 1 });
    expect(sources[0].docId).toBe("trail");
  });

  it("keeps only the most recent messages", async () => {
    const { llm, calls } = fakeLLM();
    const rag = createRAG({
      embedder,
      store: memoryStore(),
      llm,
      limits: { maxHistoryMessages: 2, maxHistoryLength: 15 },
    });
    const long = [
      { role: "user" as const, content: "first message" },
      { role: "assistant" as const, content: "second" },
      { role: "user" as const, content: "a too long third message" },
      { role: "assistant" as const, content: "fourth" },
    ];
    await rag.query("q", { history: long, rewriteQuestion: false });
    // Two messages allowed, but the third is over the length budget: only "fourth" fits.
    expect(calls[0].map((m) => m.content)).toEqual([
      expect.any(String),
      "fourth",
      expect.stringContaining("Question: q"),
    ]);
  });

  it("rejects malformed history", async () => {
    const { rag } = await setup();
    await expect(
      rag.query("q", { history: [{ role: "system", content: "x" }] as never }),
    ).rejects.toThrow(/history message/);
    await expect(rag.query("q", { history: "hi" as never })).rejects.toThrow(/array/);
  });

  it("streams with history too", async () => {
    const { rag, calls } = await setup();
    const { textStream } = await rag.query("How much is it?", { history, stream: true });
    for await (const _ of textStream) void _;
    expect(calls[1].map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
  });
});

describe("deleteDocument and listDocuments", () => {
  it("lists and deletes documents", async () => {
    const { rag } = await setup();
    expect(await rag.listDocuments()).toEqual([
      { docId: "alpine", chunks: 1 },
      { docId: "faq", chunks: 1 },
      { docId: "trail", chunks: 1 },
    ]);
    await rag.deleteDocument("alpine");
    await rag.deleteDocument("not-stored");
    expect((await rag.listDocuments()).map((d) => d.docId)).toEqual(["faq", "trail"]);
  });

  it("validates its input and needs a store that can list", async () => {
    const { rag } = await setup();
    await expect(rag.deleteDocument("")).rejects.toThrow(/needs a docId/);
    const minimal: VectorStore = {
      async add() {},
      async deleteDocument() {},
      async search() {
        return [];
      },
    };
    const bare = createRAG({ embedder, store: minimal, llm: fakeLLM().llm });
    await expect(bare.listDocuments()).rejects.toThrow(/does not support/);
  });
});
