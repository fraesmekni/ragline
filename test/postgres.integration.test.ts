import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createRAG } from "../src/index";
import { postgresStore } from "../src/postgres";
import type { Embedder, LLM } from "../src/types";

// Loads DATABASE_URL from .env when present. Never commit .env.
try {
  process.loadEnvFile();
} catch {
  // no .env file: rely on the environment
}
const connectionString = process.env.DATABASE_URL;

/** Small fake vectors, so no OpenAI key or cost is needed. */
const embedder: Embedder = {
  id: "fake:integration",
  async embed(texts) {
    return texts.map((t) => {
      const l = t.toLowerCase();
      return [
        l.includes("cat") ? 1 : 0.01,
        l.includes("dog") ? 1 : 0.01,
        l.includes("fish") ? 1 : 0.01,
        0.01,
      ];
    });
  },
};

const llm: LLM = {
  async generate() {
    return "answer [1]";
  },
  async *stream() {
    yield "answer";
  },
};

// A fresh table per run, dropped at the end.
const table = `ragline_test_${randomBytes(4).toString("hex")}`;

describe.skipIf(!connectionString)("postgresStore against a real database", () => {
  const store = postgresStore({ connectionString, table });

  afterAll(async () => {
    await store.close();
    const pg = await import("pg");
    const pool = new pg.default.Pool({ connectionString });
    await pool.query(`DROP TABLE IF EXISTS "public"."${table}"`);
    await pool.end();
  });

  it("ingests, searches, filters, lists and deletes", async () => {
    const rag = createRAG({ embedder, llm, store, tenantId: "acme" });
    await rag.ingest([
      { docId: "cats", text: "All about the cat.", metadata: { kind: "pet" } },
      { docId: "dogs", text: "All about the dog.", metadata: { kind: "pet" } },
      { docId: "fish", text: "All about the fish.", metadata: { kind: "food" } },
    ]);

    const answer = await rag.query("Tell me about the cat");
    expect(answer.sources[0].docId).toBe("cats");
    expect(answer.sources[0].score).toBeGreaterThan(0.9);

    const food = await rag.query("cat", { filter: { kind: "food" } });
    expect(food.sources.map((s) => s.docId)).toEqual(["fish"]);

    const again = await rag.ingest({
      docId: "cats",
      text: "All about the cat.",
      metadata: { kind: "pet" },
    });
    expect(again).toMatchObject({ embedded: 0, reused: 1 });

    expect(await rag.listDocuments()).toEqual([
      { docId: "cats", chunks: 1 },
      { docId: "dogs", chunks: 1 },
      { docId: "fish", chunks: 1 },
    ]);

    // Another tenant sees nothing.
    const other = createRAG({ embedder, llm, store, tenantId: "other" });
    expect(await other.listDocuments()).toEqual([]);

    // Hybrid search: the exact word "fish" is found by the keyword search.
    const hybrid = await rag.query("fish", { hybrid: true });
    expect(hybrid.sources[0]).toMatchObject({ docId: "fish", keywordMatch: true });
    const noWords = await store.keywordSearch("dog fish", [1, 0, 0, 0], 5, {
      tenantId: "acme",
    });
    expect(noWords).toEqual([]);

    await rag.deleteDocument("dogs");
    expect((await rag.listDocuments()).map((d) => d.docId)).toEqual(["cats", "fish"]);
  });
});
