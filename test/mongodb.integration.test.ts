import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { afterAll, describe, expect, it } from "vitest";
import { createRAG } from "../src/index";
import { mongoStore } from "../src/mongodb";
import type { Embedder, LLM } from "../src/types";

// Loads MONGODB_URI from .env when present. Never commit .env.
try {
  process.loadEnvFile();
} catch {
  // no .env file: rely on the environment
}
const uri = process.env.MONGODB_URI;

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
/**
 * Drops a test collection after deleting its search indexes and waiting until
 * Atlas has removed them: deleted indexes keep their slot for a while, and free
 * clusters allow only 3, so the next suite could otherwise hit the limit.
 */
async function dropTestCollection(db: string, collection: string): Promise<void> {
  const client = new MongoClient(uri as string);
  try {
    const col = client.db(db).collection(collection);
    const names = async () => {
      try {
        return (await col.listSearchIndexes().toArray()).map((i) => i.name as string);
      } catch {
        return []; // the collection was never created
      }
    };
    for (const name of await names()) await col.dropSearchIndex(name);
    for (let i = 0; i < 60 && (await names()).length > 0; i++) {
      await new Promise((r) => setTimeout(r, 2000));
    }
    await col.drop().catch(() => {});
  } finally {
    await client.close();
  }
}

const llm: LLM = {
  generate: async () => "ok",
  async *stream() {
    yield "ok";
  },
};

describe.skipIf(!uri)("mongoStore against Atlas", () => {
  const db = "ragline_test";
  const collection = `chunks_${randomBytes(4).toString("hex")}`;
  const store = mongoStore({ uri, db, collection });

  afterAll(async () => {
    await store.close();
    await dropTestCollection(db, collection);
  }, 150_000);

  it("creates the index, ingests, searches, isolates tenants and replaces documents", async () => {
    const acme = createRAG({ embedder, llm, store, tenantId: "acme" });
    const other = createRAG({ embedder, llm, store, tenantId: "other" });

    await acme.ingest({ text: "Cats are independent.", docId: "cats" });
    await acme.ingest({ text: "Dogs are loyal.", docId: "dogs" });
    await other.ingest({ text: "Fish are quiet.", docId: "fish" });

    // Atlas indexes new writes within about a second; retry briefly.
    const waitFor = async <T>(
      fn: () => Promise<T>,
      ok: (v: T) => boolean,
    ): Promise<T> => {
      for (let i = 0; i < 30; i++) {
        const v = await fn();
        if (ok(v)) return v;
        await new Promise((r) => setTimeout(r, 1000));
      }
      return fn();
    };

    const cats = await waitFor(
      () => acme.query("tell me about cats", { topK: 5 }),
      (a) => a.sources.length === 2,
    );
    expect(cats.sources[0].docId).toBe("cats");
    expect(cats.sources.every((s) => s.tenantId === "acme")).toBe(true);

    const fish = await waitFor(
      () => other.query("fish", { topK: 5 }),
      (a) => a.sources.length === 1,
    );
    expect(fish.sources.map((s) => s.docId)).toEqual(["fish"]);

    await acme.ingest({ text: "Cats nap all day.", docId: "cats" });
    const replaced = await waitFor(
      () => acme.query("cats", { topK: 5 }),
      (a) => a.sources.some((s) => s.text === "Cats nap all day."),
    );
    expect(replaced.sources.filter((s) => s.docId === "cats")).toHaveLength(1);

    // Unchanged text is not embedded again: the cache lives in MongoDB.
    const again = await acme.ingest({ text: "Dogs are loyal.", docId: "dogs" });
    expect(again).toMatchObject({ embedded: 0, reused: 1 });

    // The store created its regular indexes, including the unique chunk index.
    const client = new MongoClient(uri as string);
    try {
      const names = (await client.db(db).collection(collection).indexes()).map(
        (i) => i.name,
      );
      expect(names).toEqual(
        expect.arrayContaining(["ragline_chunk", "ragline_doc", "ragline_hash"]),
      );
    } finally {
      await client.close();
    }
  });
});

describe.skipIf(!uri)("mongoStore filters against Atlas", () => {
  const db = "ragline_test";
  const collection = `chunks_${randomBytes(4).toString("hex")}`;
  // The first store creates a plain index; the second adds a filter field,
  // which makes Ragline update the existing index on Atlas.
  const plain = mongoStore({ uri, db, collection });
  const filtered = mongoStore({ uri, db, collection, filterFields: ["kind"] });

  afterAll(async () => {
    await plain.close();
    await filtered.close();
    await dropTestCollection(db, collection);
  }, 150_000);

  const waitFor = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> => {
    for (let i = 0; i < 60; i++) {
      try {
        const v = await fn();
        if (ok(v)) return v;
      } catch {
        // the index may still be rebuilding
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    return fn();
  };

  it("adds filter fields to an existing index, filters, lists and deletes", async () => {
    const first = createRAG({ embedder, llm, store: plain });
    await first.ingest([
      { docId: "cat", text: "Cats are independent.", metadata: { kind: "pet" } },
      { docId: "dog", text: "Dogs are loyal.", metadata: { kind: "pet" } },
      { docId: "catfish", text: "Catfish live in rivers.", metadata: { kind: "wild" } },
    ]);

    const rag = createRAG({ embedder, llm, store: filtered });
    await filtered.ensureIndex(4); // updates the index and waits until it is ready

    const wild = await waitFor(
      () => rag.query("cat", { topK: 5, filter: { kind: "wild" } }),
      (a) => a.sources.length === 1,
    );
    expect(wild.sources.map((s) => s.docId)).toEqual(["catfish"]);

    const pets = await rag.query("cat", { topK: 5, filter: { kind: ["pet"] } });
    expect(pets.sources.map((s) => s.docId).sort()).toEqual(["cat", "dog"]);

    // Scores are on a 0 to 1 scale, so minScore drops the weak match.
    const strong = await rag.query("cat", {
      topK: 5,
      filter: { kind: "pet" },
      minScore: 0.9,
    });
    expect(strong.sources.map((s) => s.docId)).toEqual(["cat"]);

    expect(await rag.listDocuments()).toEqual([
      { docId: "cat", chunks: 1 },
      { docId: "catfish", chunks: 1 },
      { docId: "dog", chunks: 1 },
    ]);
    await rag.deleteDocument("dog");
    expect((await rag.listDocuments()).map((d) => d.docId)).toEqual(["cat", "catfish"]);
  });
});

describe.skipIf(!uri)("mongoStore hybrid search against Atlas", () => {
  const db = "ragline_test";
  const collection = `chunks_${randomBytes(4).toString("hex")}`;
  // Only the Atlas Search index: free clusters allow 3 search indexes in total.
  const store = mongoStore({
    uri,
    db,
    collection,
    autoCreateIndex: false,
    filterFields: ["kind"],
  });

  afterAll(async () => {
    await store.close();
    await dropTestCollection(db, collection);
  }, 150_000);

  it("creates the search index and finds chunks with every word", async () => {
    await store.ensureSearchIndex(); // creates it and waits until it is ready
    const chunk = (docId: string, text: string, kind: string, embedding: number[]) => ({
      id: `${docId}#0`,
      docId,
      text,
      embedding,
      metadata: { kind },
      tenantId: "acme",
    });
    await store.add([
      chunk("alp2", "Alpine 2 Tent, SKU TNT-ALP2, rated to -20 C.", "tent", [1, 0, 0, 0]),
      chunk(
        "trl3",
        "Trailhead 3 Tent, SKU TNT-TRL3, three seasons.",
        "tent",
        [0.9, 0.1, 0, 0],
      ),
      chunk("boot", "Ridge hiking boots, SKU BOT-RDG, waterproof.", "boot", [0, 1, 0, 0]),
      {
        ...chunk("trl3", "Trailhead 3 Tent, SKU TNT-TRL3.", "tent", [1, 0, 0, 0]),
        tenantId: "other",
      },
    ]);

    const scope = { tenantId: "acme" };
    const kw = async (text: string, filter?: Record<string, string>) =>
      ((await store.keywordSearch(text, [1, 0, 0, 0], 5, scope, { filter })) ?? []).map(
        (h) => h.docId,
      );

    // Atlas indexes new writes within a few seconds; retry briefly.
    let code: string[] = [];
    for (let i = 0; i < 30 && code.length === 0; i++) {
      code = await kw("TNT-TRL3");
      if (code.length === 0) await new Promise((r) => setTimeout(r, 2000));
    }
    expect(code).toEqual(["trl3"]);

    expect(await kw("boot")).toEqual(["boot"]); // "boots" stemmed by lucene.english
    expect(await kw("tent waterproof")).toEqual([]); // every word must match
    expect((await kw("sku", { kind: "tent" })).sort()).toEqual(["alp2", "trl3"]);

    const [hit] = (await store.keywordSearch("TNT-ALP2", [1, 0, 0, 0], 5, scope)) ?? [];
    expect(hit.score).toBeCloseTo(1);
  });
});
