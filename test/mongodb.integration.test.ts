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
    const client = new MongoClient(uri as string);
    try {
      await client.db(db).collection(collection).drop();
    } finally {
      await client.close();
    }
  });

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
