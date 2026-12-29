import type { Document } from "mongodb";
import { describe, expect, it } from "vitest";
import {
  connectHint,
  createMongoStore,
  dbFromUri,
  explainIndexLimit,
  mongoStore,
  sanitizeMetadata,
  searchIndexDefinition,
  vectorIndexDefinition,
  vectorScore,
} from "../src/stores/mongodb";
import type { ChunkCollection, MongoChunkDocument } from "../src/stores/mongodb";
import { createRAG } from "../src/index";
import type { Chunk, StoreScope } from "../src/types";

/**
 * An in-memory stand-in for an Atlas collection: enough of bulkWrite,
 * deleteMany, $vectorSearch and the search-index API to test the store.
 */
function fakeAtlas(
  opts: {
    readyAfterPolls?: number;
    existingIndex?: Document;
    filterFields?: string[];
    similarity?: "cosine" | "dotProduct" | "euclidean";
    /** Search indexes the fake cluster allows, like the 3 of a free M0 cluster. */
    indexLimit?: number;
  } = {},
) {
  const docs: MongoChunkDocument[] = [];
  const indexes: Document[] = opts.existingIndex ? [opts.existingIndex] : [];
  const pipelines: Document[][] = [];
  const indexUpdates: Document[] = [];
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
      if (pipeline[0].$match) {
        const counts = new Map<string, number>();
        for (const d of docs.filter((d) => d.tenantId === pipeline[0].$match.tenantId)) {
          counts.set(d.docId, (counts.get(d.docId) ?? 0) + 1);
        }
        const rows = [...counts]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([_id, chunks]) => ({ _id, chunks }));
        return { toArray: async () => rows };
      }
      if (pipeline[0].$search) {
        // Evaluates the compound shape the store builds: every "must" word, every filter.
        const { must, filter } = pipeline[0].$search.compound as {
          must: { text: { query: string } }[];
          filter: Document[];
        };
        const words = (d: MongoChunkDocument) =>
          (d.text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map((w) =>
            w.endsWith("s") ? w.slice(0, -1) : w,
          );
        const hits = docs
          .filter((d) =>
            must.every((m) => words(d).includes(m.text.query.replace(/s$/, ""))),
          )
          .filter((d) =>
            filter.every((f) => {
              if (f.equals) return d.tenantId === f.equals.value;
              const value = d.metadata?.[f.in.path.replace("metadata.", "")];
              const items = Array.isArray(value) ? value : [value];
              return items.some((v) => f.in.value.includes(v));
            }),
          )
          .slice(0, pipeline[1].$limit);
        return { toArray: async () => hits };
      }
      const vs = pipeline[0].$vectorSearch;
      // Evaluates the filter shapes the store builds: { tenantId } or { $and: [...] }.
      const clauses: Document[] = vs.filter.$and ?? [vs.filter];
      const matches = (d: MongoChunkDocument) =>
        clauses.every((clause) =>
          Object.entries(clause).every(([path, cond]) => {
            const value =
              path === "tenantId"
                ? d.tenantId
                : d.metadata?.[path.replace("metadata.", "")];
            const items = Array.isArray(value) ? value : [value];
            const wanted = (cond as Document).$in ?? [(cond as Document).$eq];
            return items.some((v) => wanted.includes(v));
          }),
        );
      const results = docs
        .filter(matches)
        .map((d) => {
          const { embedding, ...rest } = d;
          // Atlas reports cosine similarity on a 0 to 1 scale.
          return { ...rest, score: (1 + cosine(vs.queryVector, embedding)) / 2 };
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
            if (polls >= (opts.readyAfterPolls ?? 1)) {
              idx.queryable = true;
              idx.status = "READY";
            }
          }
          return indexes.filter((i) => i.name === name);
        },
      };
    },
    async updateSearchIndex(name: string, definition: Document) {
      indexUpdates.push(definition);
      const idx = indexes.find((i) => i.name === name);
      if (idx) Object.assign(idx, { latestDefinition: definition, status: "BUILDING" });
      polls = 0;
    },
    async createSearchIndex(desc: Document) {
      if (indexes.length >= (opts.indexLimit ?? Infinity)) {
        throw new Error(
          "The maximum number of FTS indexes has been reached for this instance size.",
        );
      }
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
    {
      indexTimeoutMs: 60_000,
      filterFields: opts.filterFields,
      similarity: opts.similarity,
    },
  );
  return {
    store,
    docs,
    indexes,
    indexUpdates,
    regularIndexes,
    pipelines,
    isClosed: () => closed,
  };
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

describe("mongoStore: metadata filters and listing", () => {
  const meta = (category: string, extra: Partial<Chunk> = {}) =>
    chunk(`${category}#0`, [1, 0], { docId: category, metadata: { category }, ...extra });

  it("declares filter fields in a new index", async () => {
    const { store, indexes } = fakeAtlas({ filterFields: ["category", "inStock"] });
    await store.add([meta("tents")]);
    expect(indexes[0].latestDefinition).toEqual(
      vectorIndexDefinition(2, "cosine", ["category", "inStock"]),
    );
    expect(indexes[0].latestDefinition.fields).toContainEqual({
      type: "filter",
      path: "metadata.category",
    });
  });

  it("filters inside $vectorSearch, always with the tenant", async () => {
    const { store, pipelines } = fakeAtlas({ filterFields: ["category"] });
    await store.add([
      meta("tents"),
      meta("boots"),
      meta("tents", { tenantId: "t2", id: "x" }),
    ]);

    const one = await store.search([1, 0], 5, t1, { filter: { category: "tents" } });
    expect(one.map((r) => r.docId)).toEqual(["tents"]);
    expect(pipelines.at(-1)?.[0].$vectorSearch.filter).toEqual({
      $and: [{ tenantId: { $eq: "t1" } }, { "metadata.category": { $eq: "tents" } }],
    });

    const many = await store.search([1, 0], 5, t1, {
      filter: { category: ["tents", "boots"] },
    });
    expect(many).toHaveLength(2);
    expect(pipelines.at(-1)?.[0].$vectorSearch.filter.$and[1]).toEqual({
      "metadata.category": { $in: ["tents", "boots"] },
    });
  });

  it("explains how to filter on a field that is not indexed", async () => {
    const { store } = fakeAtlas();
    await expect(
      store.search([1, 0], 1, t1, { filter: { category: "tents" } }),
    ).rejects.toThrow(/filterFields: \["category"\]/);
  });

  it("updates an existing index with new filter fields, keeping the old ones", async () => {
    const { store, indexUpdates, indexes } = fakeAtlas({
      filterFields: ["inStock"],
      readyAfterPolls: 2,
      existingIndex: {
        name: "ragline_vector_index",
        queryable: true,
        status: "READY",
        latestDefinition: vectorIndexDefinition(2, "dotProduct", ["category"]),
      },
    });
    await store.add([meta("tents")]);
    expect(indexUpdates).toEqual([
      vectorIndexDefinition(2, "dotProduct", ["category", "inStock"]),
    ]);
    // It waited for the rebuild to finish.
    expect(indexes[0].status).toBe("READY");
  });

  it("leaves an index alone when it already has the filter fields", async () => {
    const { store, indexUpdates } = fakeAtlas({
      filterFields: ["category"],
      existingIndex: {
        name: "ragline_vector_index",
        queryable: true,
        status: "READY",
        latestDefinition: vectorIndexDefinition(2, "cosine", ["category"]),
      },
    });
    await store.add([meta("tents")]);
    expect(indexUpdates).toEqual([]);
  });

  it("rejects unsafe filter field names", () => {
    expect(() =>
      createMongoStore(
        {
          getCollection: async () => ({}) as ChunkCollection,
          createCollection: async () => {},
          close: async () => {},
        },
        { filterFields: ["$where"] },
      ),
    ).toThrow(/Invalid filter field/);
  });

  it("lists documents of one tenant with chunk counts", async () => {
    const { store, pipelines } = fakeAtlas();
    await store.add([
      chunk("b#0", [1, 0], { docId: "b" }),
      chunk("a#0", [1, 0], { docId: "a" }),
      chunk("a#1", [1, 0], { docId: "a" }),
      chunk("c#0", [1, 0], { docId: "c", tenantId: "t2" }),
    ]);
    expect(await store.listDocuments(t1)).toEqual([
      { docId: "a", chunks: 2 },
      { docId: "b", chunks: 1 },
    ]);
    expect(pipelines.at(-1)?.[0]).toEqual({ $match: { tenantId: "t1" } });
    await expect(store.listDocuments({ tenantId: "" })).rejects.toThrow();
  });
});

describe("mongoStore hybrid search (with a fake Atlas)", () => {
  const products = [
    chunk("alp2", [1, 0], {
      docId: "alp2",
      text: "Alpine 2 Tent SKU TNT-ALP2",
      metadata: { kind: "tent" },
    }),
    chunk("trl3", [0.9, 0.1], {
      docId: "trl3",
      text: "Trailhead 3 Tent SKU TNT-TRL3",
      metadata: { kind: "tent" },
    }),
    chunk("boot", [0, 1], {
      docId: "boot",
      text: "Ridge boots SKU BOT-RDG",
      metadata: { kind: "boot" },
    }),
  ];

  it("creates the search index on demand with ensureSearchIndex()", async () => {
    const { store, indexes } = fakeAtlas({ readyAfterPolls: 2 });
    await store.ensureSearchIndex();
    await store.ensureSearchIndex(); // safe to call again
    expect(indexes.map((i) => i.name)).toEqual(["ragline_search_index"]);
    expect(indexes[0].queryable).toBe(true);
  });

  it("explains the free-tier search index limit", async () => {
    const { store } = fakeAtlas({ indexLimit: 1 });
    await store.add(products);
    await expect(store.keywordSearch("tent", [1, 0], 5, t1)).rejects.toThrow(
      /ragline_search_index.*search index limit \(3 on free M0/,
    );
    const other = new Error("boom");
    expect(explainIndexLimit(other, "x")).toBe(other);
  });

  it("creates the Atlas Search index on first use, then finds every word", async () => {
    const { store, indexes, pipelines } = fakeAtlas({ readyAfterPolls: 2 });
    await store.add(products);
    const hits = await store.keywordSearch?.("Is TNT-TRL3 a tent?", [1, 0], 5, t1);
    expect(hits?.map((h) => h.docId)).toEqual(["trl3"]);
    expect(hits?.[0].score).toBeCloseTo(vectorScore([1, 0], [0.9, 0.1], "cosine"));
    expect(hits?.[0]).not.toHaveProperty("embedding");

    const search = indexes.find((i) => i.name === "ragline_search_index");
    expect(search?.latestDefinition).toEqual(searchIndexDefinition());
    expect(search?.queryable).toBe(true);
    expect(pipelines.at(-1)?.[0].$search.compound).toEqual({
      must: ["tnt", "trl3", "tent"].map((query) => ({ text: { query, path: "text" } })),
      filter: [{ equals: { path: "tenantId", value: "t1" } }],
    });
  });

  it("applies filters, keeps tenants apart and skips questions with no words", async () => {
    const { store, pipelines } = fakeAtlas({ filterFields: ["kind"] });
    await store.add(products);
    const kw = async (
      text: string,
      scope = t1,
      filter?: Record<string, string | string[]>,
    ) =>
      (await store.keywordSearch?.(text, [1, 0], 5, scope, { filter }))?.map(
        (h) => h.docId,
      );
    expect(await kw("sku", t1, { kind: "boot" })).toEqual(["boot"]);
    expect(await kw("sku", t1, { kind: ["tent", "boot"] })).toHaveLength(3);
    expect(await kw("sku", { tenantId: "t2" })).toEqual([]);
    const searches = pipelines.length;
    expect(await kw("what is the")).toEqual([]);
    expect(pipelines).toHaveLength(searches);
    await expect(
      store.keywordSearch?.("sku", [1, 0], 5, t1, { filter: { color: "red" } }),
    ).rejects.toThrow(/filterFields/);
  });

  it("adds new filter fields to an existing search index", async () => {
    const { store, indexUpdates } = fakeAtlas({
      filterFields: ["inStock"],
      existingIndex: {
        name: "ragline_search_index",
        queryable: true,
        status: "READY",
        latestDefinition: searchIndexDefinition(["kind"]),
      },
    });
    await store.keywordSearch?.("tent", [1, 0], 5, t1);
    expect(indexUpdates).toEqual([searchIndexDefinition(["kind", "inStock"])]);
  });

  it("runs hybrid queries end to end", async () => {
    const { store } = fakeAtlas();
    const rag = createRAG({
      embedder: {
        async embed(texts) {
          return texts.map(() => [1, 0]);
        },
      },
      llm: {
        async generate() {
          return "ok";
        },
        async *stream() {
          yield "ok";
        },
      },
      store,
      hybrid: true,
      topK: 2,
    });
    await store.add(products.map((p) => ({ ...p, tenantId: "default" })));
    const answer = await rag.query("BOT-RDG");
    expect(answer.sources.map((s) => [s.docId, s.keywordMatch ?? false])).toContainEqual([
      "boot",
      true,
    ]);
  });

  it("scores vectors like Atlas for every similarity", () => {
    expect(vectorScore([1, 0], [1, 0], "cosine")).toBe(1);
    expect(vectorScore([1, 0], [-1, 0], "cosine")).toBe(0);
    expect(vectorScore([0, 0], [1, 0], "cosine")).toBe(0);
    expect(vectorScore([1, 0], [1, 0], "dotProduct")).toBe(1);
    expect(vectorScore([1, 0], [1, 0], "euclidean")).toBe(1);
    expect(vectorScore([0, 0], [3, 4], "euclidean")).toBeCloseTo(1 / 6);
  });
});
