import type { Document } from "mongodb";
import { describe, expect, it } from "vitest";
import {
  connectHint,
  createMongoStore,
  dbFromUri,
  mongoStore,
  sanitizeMetadata,
  vectorIndexDefinition,
} from "../src/stores/mongodb";
import type { ChunkCollection, MongoChunkDocument } from "../src/stores/mongodb";
import type { Chunk, StoreScope } from "../src/types";

/**
 * An in-memory stand-in for an Atlas collection: enough of bulkWrite,
 * deleteMany, $vectorSearch and the search-index API to test the store.
 */
function fakeAtlas(opts: { readyAfterPolls?: number; existingIndex?: Document } = {}) {
  const docs: MongoChunkDocument[] = [];
  const indexes: Document[] = opts.existingIndex ? [opts.existingIndex] : [];
  const pipelines: Document[][] = [];
  const regularIndexes: Document[][] = [];
  let collectionExists = Boolean(opts.existingIndex);
  let polls = 0;

  const cosine = (a: number[], b: number[]) => {
    let dot = 0;
    let na = 0;
    let nb = 0;
    a.forEach((x, i) => {
      dot += x * b[i];
      na += x * x;
      nb += b[i] * b[i];
    });
    return dot / Math.sqrt(na * nb);
  };

  const collection = {
    async bulkWrite(ops: Document[]) {
      for (const { updateOne } of ops) {
        const { filter, update } = updateOne;
        const existing = docs.find(
          (d) => d.tenantId === filter.tenantId && d.chunkId === filter.chunkId,
        );
        if (existing) Object.assign(existing, update.$set);
        else docs.push({ ...filter, ...update.$set, ...update.$setOnInsert });
      }
      return {};
    },
    async deleteMany(filter: Document) {
      for (let i = docs.length - 1; i >= 0; i--) {
        if (docs[i].tenantId === filter.tenantId && docs[i].docId === filter.docId) {
          docs.splice(i, 1);
        }
      }
      return {};
    },
    aggregate(pipeline: Document[]) {
      pipelines.push(pipeline);
      const vs = pipeline[0].$vectorSearch;
      const results = docs
        .filter((d) => d.tenantId === vs.filter.tenantId.$eq)
        .map((d) => {
          const { embedding, ...rest } = d;
          return { ...rest, score: cosine(vs.queryVector, embedding) };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, vs.limit);
      return { toArray: async () => results };
    },
    find(filter: Document) {
      const wanted = new Set(filter.contentHash.$in as string[]);
      const found = docs
        .filter(
          (d) =>
            d.tenantId === filter.tenantId && d.contentHash && wanted.has(d.contentHash),
        )
        .map((d) => ({ contentHash: d.contentHash, embedding: d.embedding }));
      return { toArray: async () => found };
    },
    async createIndexes(specs: Document[]) {
      regularIndexes.push(specs);
      return specs.map((s) => s.name);
    },
    listSearchIndexes(name: string) {
      return {
        toArray: async () => {
          if (!collectionExists) throw Object.assign(new Error("ns"), { code: 26 });
          polls++;
          for (const idx of indexes) {
            if (polls >= (opts.readyAfterPolls ?? 1)) idx.queryable = true;
          }
          return indexes.filter((i) => i.name === name);
        },
      };
    },
    async createSearchIndex(desc: Document) {
      indexes.push({
        name: desc.name,
        queryable: false,
        status: "PENDING",
        latestDefinition: desc.definition,
      });
      return desc.name;
    },
  };

  let closed = false;
  const store = createMongoStore(
    {
      getCollection: async () => collection as unknown as ChunkCollection,
      createCollection: async () => {
        collectionExists = true;
      },
      close: async () => {
        closed = true;
      },
      sleep: async () => {},
    },
    { indexTimeoutMs: 60_000 },
  );
  return { store, docs, indexes, regularIndexes, pipelines, isClosed: () => closed };
}

function chunk(id: string, embedding: number[], extra: Partial<Chunk> = {}): Chunk {
  return { id, docId: "doc", text: id, embedding, tenantId: "t1", ...extra };
}
const t1 = { tenantId: "t1" };

describe("mongoStore (with a fake Atlas)", () => {
  it("creates the collection and vector index on first write, then waits for it", async () => {
    const { store, indexes } = fakeAtlas({ readyAfterPolls: 3 });
    await store.add([chunk("a", [1, 0, 0])]);
    expect(indexes).toHaveLength(1);
    expect(indexes[0].latestDefinition).toEqual(vectorIndexDefinition(3));
    expect(indexes[0].queryable).toBe(true);
  });

  it("creates the index only once", async () => {
    const { store, indexes } = fakeAtlas();
    await store.add([chunk("a", [1, 0])]);
    await store.add([chunk("b", [0, 1])]);
    await store.search([1, 0], 1, t1);
    expect(indexes).toHaveLength(1);
  });

  it("refuses an index built for a different embedding size", async () => {
    const { store } = fakeAtlas({
      existingIndex: {
        name: "ragline_vector_index",
        queryable: true,
        latestDefinition: vectorIndexDefinition(1536),
      },
    });
    await expect(store.add([chunk("a", [1, 0])])).rejects.toThrow(/expects 1536/);
  });

  it("upserts by tenant and chunk id, keeping createdAt", async () => {
    const { store, docs } = fakeAtlas();
    await store.add([chunk("a", [1, 0])]);
    const createdAt = docs[0].createdAt;
    await store.add([chunk("a", [1, 0], { text: "updated" })]);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ text: "updated", createdAt, chunkId: "a" });
  });

  it("filters every search by tenant", async () => {
    const { store, pipelines } = fakeAtlas();
    await store.add([chunk("a", [1, 0]), chunk("b", [1, 0], { tenantId: "t2" })]);
    const results = await store.search([1, 0], 5, t1);
    expect(results.map((r) => r.id)).toEqual(["a"]);
    expect(pipelines[0][0].$vectorSearch.filter).toEqual({ tenantId: { $eq: "t1" } });
  });

  it("maps documents back to search results without the embedding", async () => {
    const { store } = fakeAtlas();
    await store.add([chunk("a", [1, 0], { metadata: { page: 4 } })]);
    const [result] = await store.search([1, 0], 1, t1);
    expect(result).toEqual({
      id: "a",
      docId: "doc",
      text: "a",
      metadata: { page: 4 },
      tenantId: "t1",
      score: expect.closeTo(1),
    });
  });

  it("asks Atlas for enough candidates, within its limit", async () => {
    const { store, pipelines } = fakeAtlas();
    await store.add([chunk("a", [1, 0])]);
    await store.search([1, 0], 2, t1);
    await store.search([1, 0], 1000, t1);
    expect(pipelines[0][0].$vectorSearch.numCandidates).toBe(100);
    expect(pipelines[1][0].$vectorSearch.numCandidates).toBe(10_000);
  });

  it("deletes a document only within its tenant", async () => {
    const { store, docs } = fakeAtlas();
    await store.add([chunk("a", [1, 0]), chunk("b", [1, 0], { tenantId: "t2" })]);
    await store.deleteDocument("doc", t1);
    expect(docs.map((d) => d.tenantId)).toEqual(["t2"]);
  });

  it("refuses unscoped calls", async () => {
    const { store } = fakeAtlas();
    const none = undefined as unknown as StoreScope;
    await expect(store.search([1, 0], 1, none)).rejects.toThrow(/tenantId/);
    await expect(store.deleteDocument("doc", { tenantId: "" })).rejects.toThrow(
      /tenantId/,
    );
    await expect(store.add([chunk("a", [1, 0], { tenantId: "" })])).rejects.toThrow(
      /tenantId/,
    );
  });

  it("rejects unsafe metadata before writing", async () => {
    const { store, docs } = fakeAtlas();
    await expect(
      store.add([chunk("a", [1, 0], { metadata: { $where: "evil" } })]),
    ).rejects.toThrow(/Invalid key/);
    expect(docs).toHaveLength(0);
  });

  it("creates the regular indexes it needs, including a unique chunk index", async () => {
    const { store, regularIndexes } = fakeAtlas();
    await store.add([chunk("a", [1, 0])]);
    expect(regularIndexes[0].map((i) => i.name)).toEqual([
      "ragline_chunk",
      "ragline_doc",
      "ragline_hash",
    ]);
    expect(regularIndexes[0][0]).toMatchObject({
      key: { tenantId: 1, chunkId: 1 },
      unique: true,
    });
  });

  it("stores content hashes and finds cached embeddings within a tenant", async () => {
    const { store, docs } = fakeAtlas();
    await store.add([
      chunk("a", [1, 0], { contentHash: "h1" }),
      chunk("b", [0, 1], { contentHash: "h2", tenantId: "t2" }),
    ]);
    expect(docs[0].contentHash).toBe("h1");
    const found = await store.findEmbeddings?.(["h1", "h2", "h3"], t1);
    expect(found).toEqual(new Map([["h1", [1, 0]]]));
    expect(await store.findEmbeddings?.([], t1)).toEqual(new Map());
  });

  it("does nothing for an empty batch and closes its connection", async () => {
    const { store, indexes, isClosed } = fakeAtlas();
    await store.add([]);
    expect(indexes).toHaveLength(0);
    await store.close();
    expect(isClosed()).toBe(true);
  });

  it("times out if the index never becomes ready", async () => {
    const { store } = fakeAtlas({ readyAfterPolls: Infinity });
    const slow = createMongoStore(
      {
        getCollection: async () =>
          ({
            createIndexes: async () => [],
            listSearchIndexes: () => ({
              toArray: async () => [{ name: "ragline_vector_index", queryable: false }],
            }),
          }) as unknown as ChunkCollection,
        createCollection: async () => {},
        close: async () => {},
        sleep: async () => {},
      },
      { indexTimeoutMs: -1 },
    );
    await expect(slow.ensureIndex(2)).rejects.toThrow(/not ready/);
    await store.close();
  });

  it("reports a failed index", async () => {
    const failing = createMongoStore(
      {
        getCollection: async () =>
          ({
            createIndexes: async () => [],
            listSearchIndexes: () => ({
              toArray: async () => [
                { name: "ragline_vector_index", queryable: false, status: "FAILED" },
              ],
            }),
          }) as unknown as ChunkCollection,
        createCollection: async () => {},
        close: async () => {},
        sleep: async () => {},
      },
      {},
    );
    await expect(failing.ensureIndex(2)).rejects.toThrow(/FAILED/);
    await expect(failing.ensureIndex(0)).rejects.toThrow(/positive integer/);
  });
});

describe("mongoStore options", () => {
  it("requires a collection and a uri or client", () => {
    expect(() => mongoStore({ collection: "", uri: "mongodb://x" })).toThrow(
      /collection/,
    );
    expect(() => mongoStore({ collection: "c" })).toThrow(/uri/);
  });

  it("does not connect until it is used", async () => {
    const store = mongoStore({ uri: "mongodb://127.0.0.1:1/x", collection: "c" });
    await store.close();
  });
});

describe("helpers", () => {
  it("reads the database name from a connection string", () => {
    expect(
      dbFromUri("mongodb+srv://u:p@cluster0.x.mongodb.net/app?retryWrites=true"),
    ).toBe("app");
    expect(dbFromUri("mongodb://localhost:27017/my%20db")).toBe("my db");
    expect(dbFromUri("mongodb+srv://u:p@cluster0.x.mongodb.net/?retryWrites=true")).toBe(
      undefined,
    );
    expect(dbFromUri("mongodb+srv://u:p@cluster0.x.mongodb.net")).toBe(undefined);
  });

  it("sanitizes metadata", () => {
    const date = new Date(0);
    expect(
      sanitizeMetadata({ a: 1, b: [true, null, "x"], c: { d: date }, e: undefined }),
    ).toEqual({ a: 1, b: [true, null, "x"], c: { d: date } });
    expect(() => sanitizeMetadata({ "a.b": 1 })).toThrow(/Invalid key "a.b"/);
    expect(() => sanitizeMetadata({ nested: { $gt: 1 } })).toThrow(/metadata.nested/);
    expect(() => sanitizeMetadata({ f: () => 1 })).toThrow(/function/);
  });

  it("explains common connection errors", () => {
    expect(
      connectHint(new Error("querySrv ENOTFOUND _mongodb._tcp.x.mongodb.net")),
    ).toMatch(/connection string from Atlas/);
    expect(connectHint(new Error("bad auth : authentication failed"))).toMatch(
      /password/,
    );
    expect(connectHint(new Error("Server selection timed out after 30000 ms"))).toMatch(
      /Network Access/,
    );
    expect(connectHint(new Error("something else"))).toBe("");
  });

  it("describes the index with tenant and document filters", () => {
    expect(vectorIndexDefinition(4, "dotProduct")).toEqual({
      fields: [
        { type: "vector", path: "embedding", numDimensions: 4, similarity: "dotProduct" },
        { type: "filter", path: "tenantId" },
        { type: "filter", path: "docId" },
      ],
    });
  });
});
