import { describe, expect, it } from "vitest";
import { fuseResults, keywordTerms } from "../src/hybrid";
import { createRAG } from "../src/index";
import { memoryStore } from "../src/memory";
import type { Embedder, LLM, SearchResult, VectorStore } from "../src/types";

const result = (id: string, score: number): SearchResult => ({
  id,
  docId: id,
  text: id,
  tenantId: "t",
  score,
});

describe("fuseResults", () => {
  it("ranks chunks found by both searches first and marks keyword matches", () => {
    const fused = fuseResults(
      [result("a", 0.9), result("b", 0.8), result("c", 0.7)],
      [result("c", 0.7), result("d", 0.5)],
      10,
    );
    // b and d tie on rank points: the higher vector score wins.
    expect(fused.map((r) => r.id)).toEqual(["c", "a", "b", "d"]);
    expect(fused.map((r) => r.keywordMatch ?? false)).toEqual([true, false, false, true]);
    // Scores stay on the vector scale.
    expect(fused[0].score).toBe(0.7);
  });

  it("keeps topK results", () => {
    expect(
      fuseResults([result("a", 1), result("b", 1)], [result("c", 1)], 2),
    ).toHaveLength(2);
  });
});

describe("keywordTerms", () => {
  it("splits codes, drops common words and plural s", () => {
    expect(keywordTerms("How much is the TNT-TRL3 Tents?")).toEqual([
      "much",
      "tnt",
      "trl3",
      "tent",
    ]);
    expect(keywordTerms("the boss")).toEqual(["boss"]);
    expect(keywordTerms("Prix du café à Tunis")).toEqual([
      "prix",
      "du",
      "café",
      "à",
      "tuni",
    ]);
  });
});

/** Vectors that only know "tent" and "boot": product codes look alike to them. */
const embedder: Embedder = {
  id: "fake:hybrid",
  async embed(texts) {
    return texts.map((t) => {
      const l = t.toLowerCase();
      return [l.includes("tent") ? 1 : 0.05, l.includes("boot") ? 1 : 0.05, 0.3];
    });
  },
};
const llm: LLM = {
  async generate() {
    return "ok";
  },
  async *stream() {
    yield "ok";
  },
};

const catalog = [
  { docId: "alp2", text: "Alpine 2 Tent, SKU TNT-ALP2, rated to -20 °C." },
  { docId: "trl3", text: "Trailhead 3 Tent, SKU TNT-TRL3, three seasons." },
  { docId: "ult1", text: "Featherlight 1 Tent, SKU TNT-ULT1, ultralight." },
  { docId: "boot", text: "Ridge boot, SKU BOT-RDG, waterproof." },
];

describe("memoryStore keywordSearch", () => {
  it("returns only chunks with every word, scored against the embedding", async () => {
    const store = memoryStore();
    const rag = createRAG({ embedder, llm, store });
    await rag.ingest(catalog);
    const [vector] = await embedder.embed(["TNT-TRL3"]);
    const hits = await store.keywordSearch?.("TNT-TRL3", vector, 5, {
      tenantId: "default",
    });
    expect(hits?.map((h) => h.docId)).toEqual(["trl3"]);
    expect(hits?.[0].score).toBeGreaterThan(0);
    expect(
      await store.keywordSearch?.("the", vector, 5, { tenantId: "default" }),
    ).toEqual([]);
    expect(
      await store.keywordSearch?.("TNT-TRL3", vector, 5, { tenantId: "other" }),
    ).toEqual([]);
  });

  it("applies metadata filters", async () => {
    const store = memoryStore();
    const rag = createRAG({ embedder, llm, store });
    await rag.ingest([
      { docId: "a", text: "tent alpha", metadata: { kind: "x" } },
      { docId: "b", text: "tent beta", metadata: { kind: "y" } },
    ]);
    const [vector] = await embedder.embed(["tent"]);
    const hits = await store.keywordSearch?.(
      "tent",
      vector,
      5,
      { tenantId: "default" },
      {
        filter: { kind: "y" },
      },
    );
    expect(hits?.map((h) => h.docId)).toEqual(["b"]);
  });
});

describe("createRAG hybrid search", () => {
  it("puts the exact product code first, where vectors alone cannot tell", async () => {
    const rag = createRAG({ embedder, llm, store: memoryStore(), topK: 3 });
    await rag.ingest(catalog);

    const vectorOnly = await rag.query("Is TNT-TRL3 a tent?");
    const hybrid = await rag.query("Is TNT-TRL3 a tent?", { hybrid: true });
    expect(vectorOnly.sources[0].docId).not.toBe("trl3");
    expect(hybrid.sources[0].docId).toBe("trl3");
    expect(hybrid.sources[0].keywordMatch).toBe(true);
  });

  it("keeps exact matches below minScore and maxScoreGap", async () => {
    const rag = createRAG({ embedder, llm, store: memoryStore(), hybrid: true });
    await rag.ingest(catalog);
    // "BOT-RDG" means nothing to the fake vectors, so its score is low.
    const vectorOnly = await rag.query("BOT-RDG", { minScore: 0.99, hybrid: false });
    expect(vectorOnly.sources).toEqual([]);
    const code = await rag.query("BOT-RDG", { minScore: 0.99, maxScoreGap: 0 });
    expect(code.sources.map((s) => s.docId)).toEqual(["boot"]);
  });

  it("falls back to vector results when no chunk has every word", async () => {
    const rag = createRAG({ embedder, llm, store: memoryStore(), hybrid: true });
    await rag.ingest(catalog);
    const answer = await rag.query("Which tent is warmest for winter nights?");
    expect(answer.sources.length).toBeGreaterThan(0);
    expect(answer.sources.every((s) => !s.keywordMatch)).toBe(true);
  });

  it("explains when the store has no keyword search", async () => {
    const memory = memoryStore();
    const plain: VectorStore = {
      add: memory.add,
      search: memory.search,
      deleteDocument: memory.deleteDocument,
    };
    expect(() => createRAG({ embedder, llm, store: plain, hybrid: true })).toThrow(
      /does not support hybrid search/,
    );
    const rag = createRAG({ embedder, llm, store: plain });
    await expect(rag.query("q", { hybrid: true })).rejects.toThrow(
      /does not support hybrid search/,
    );
  });
});
