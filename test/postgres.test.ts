import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRAG } from "../src/index";
import { postgresStore, tableDefinitionSql } from "../src/postgres";
import { distanceToScore, pgConnectHint } from "../src/stores/postgres";
import type { PgQueryable } from "../src/stores/postgres";
import type { Chunk, Embedder, LLM } from "../src/types";

// A real Postgres with pgvector, running in-process: no server needed.
let db: PGlite;
let pool: PgQueryable;
let tableCount = 0;
const newTable = () => `chunks_${++tableCount}`;

beforeAll(async () => {
  db = new PGlite({ extensions: { vector } });
  pool = { query: (text, values) => db.query(text, values) };
});
afterAll(async () => {
  await db.close();
});

/** Vectors from words, so similarity is predictable. */
const embedder: Embedder = {
  id: "fake:words",
  async embed(texts) {
    return texts.map((t) => {
      const l = t.toLowerCase();
      return [
        l.includes("tent") ? 1 : 0.01,
        l.includes("boot") ? 1 : 0.01,
        l.includes("price") ? 1 : 0.01,
      ];
    });
  },
};

const llm: LLM = {
  async generate() {
    return "ok [1]";
  },
  async *stream() {
    yield "ok";
  },
};

function chunk(id: string, embedding: number[], extra: Partial<Chunk> = {}): Chunk {
  return {
    id,
    docId: id.split("#")[0],
    text: `text of ${id}`,
    embedding,
    tenantId: "t1",
    ...extra,
  };
}

const scope = { tenantId: "t1" };

describe("postgresStore", () => {
  it("creates the table on first use and runs the whole pipeline", async () => {
    const table = newTable();
    const rag = createRAG({ embedder, llm, store: postgresStore({ pool, table }) });
    await rag.ingest([
      { docId: "alpine", text: "The Alpine tent is warm." },
      { docId: "trail", text: "Trail boot for hiking." },
    ]);
    const answer = await rag.query("Which tent?");
    expect(answer.sources[0].docId).toBe("alpine");
    expect(answer.sources[0].score).toBeGreaterThan(answer.sources[1].score);
    expect(answer.sources[0].score).toBeLessThanOrEqual(1);
    expect(answer.sources[1].score).toBeGreaterThanOrEqual(0);

    const { rows } = await db.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE tablename = $1 ORDER BY indexname",
      [table],
    );
    expect(rows.map((r) => r.indexname)).toEqual([
      `${table}_doc_idx`,
      `${table}_embedding_idx`,
      `${table}_hash_idx`,
      `${table}_metadata_idx`,
      `${table}_pkey`,
      `${table}_text_idx`,
    ]);
  });

  it("replaces a chunk with the same id instead of duplicating it", async () => {
    const store = postgresStore({ pool, table: newTable() });
    await store.add([chunk("a#0", [1, 0, 0])]);
    await store.add([chunk("a#0", [0, 1, 0], { text: "updated" })]);
    expect(await store.listDocuments(scope)).toEqual([{ docId: "a", chunks: 1 }]);
    const [hit] = await store.search([0, 1, 0], 5, scope);
    expect(hit.text).toBe("updated");
    expect(hit.score).toBeCloseTo(1);
  });

  it("keeps tenants apart for search, listing and deletion", async () => {
    const store = postgresStore({ pool, table: newTable() });
    await store.add([
      chunk("a#0", [1, 0, 0]),
      chunk("a#0", [1, 0, 0], { tenantId: "t2", text: "other tenant" }),
    ]);
    expect((await store.search([1, 0, 0], 5, { tenantId: "t2" }))[0].text).toBe(
      "other tenant",
    );
    await store.deleteDocument("a", { tenantId: "t2" });
    expect(await store.listDocuments({ tenantId: "t2" })).toEqual([]);
    expect(await store.listDocuments(scope)).toEqual([{ docId: "a", chunks: 1 }]);
  });

  it("filters on metadata: values, lists, array fields and several keys", async () => {
    const store = postgresStore({ pool, table: newTable() });
    await store.add([
      chunk("tent#0", [1, 0, 0], {
        metadata: { category: "tents", inStock: true, price: 289 },
      }),
      chunk("bag#0", [1, 0, 0], { metadata: { category: "bags", inStock: false } }),
      chunk("boot#0", [1, 0, 0], {
        metadata: { category: "boots", tags: ["winter", "hiking"] },
      }),
    ]);
    const ids = async (filter: Record<string, unknown>) =>
      (await store.search([1, 0, 0], 10, scope, { filter: filter as never }))
        .map((r) => r.docId)
        .sort();

    expect(await ids({ category: "tents" })).toEqual(["tent"]);
    expect(await ids({ category: ["tents", "bags"] })).toEqual(["bag", "tent"]);
    expect(await ids({ tags: "winter" })).toEqual(["boot"]);
    expect(await ids({ inStock: false })).toEqual(["bag"]);
    expect(await ids({ price: 289, category: "tents" })).toEqual(["tent"]);
    expect(await ids({ category: "tents", inStock: false })).toEqual([]);
    expect(await ids({ category: "x'); DROP TABLE users; --" })).toEqual([]);
  });

  it("reuses stored embeddings for unchanged text", async () => {
    const store = postgresStore({ pool, table: newTable() });
    const rag = createRAG({ embedder, llm, store });
    const first = await rag.ingest({ docId: "alpine", text: "The Alpine tent." });
    const second = await rag.ingest({ docId: "alpine", text: "The Alpine tent." });
    expect(first.embedded).toBe(1);
    expect(second).toMatchObject({ embedded: 0, reused: 1 });
  });

  it("returns stored embeddings by content hash", async () => {
    const store = postgresStore({ pool, table: newTable() });
    expect(await store.findEmbeddings?.(["h1"], scope)).toEqual(new Map());
    await store.add([chunk("a#0", [0.5, 0.25, 0], { contentHash: "h1" })]);
    const found = await store.findEmbeddings?.(["h1", "missing"], scope);
    expect(found).toEqual(new Map([["h1", [0.5, 0.25, 0]]]));
    expect(await store.findEmbeddings?.(["h1"], { tenantId: "t2" })).toEqual(new Map());
  });

  it("works before anything is stored", async () => {
    const store = postgresStore({ pool, table: newTable() });
    expect(await store.listDocuments(scope)).toEqual([]);
    await store.deleteDocument("nothing", scope);
    expect(await store.search([1, 0, 0], 5, scope)).toEqual([]);
  });

  it("refuses vectors of another size than the table", async () => {
    const table = newTable();
    await postgresStore({ pool, table }).add([chunk("a#0", [1, 0, 0])]);
    await expect(
      postgresStore({ pool, table }).add([chunk("b#0", [1, 0, 0, 0])]),
    ).rejects.toThrow(/stores 3-dimension vectors, but the embedder produces 4/);
  });

  it("inserts large batches in several statements", async () => {
    const store = postgresStore({ pool, table: newTable() });
    const many = Array.from({ length: 1201 }, (_, i) =>
      chunk(`doc#${i}`, [1, i / 1201, 0]),
    );
    await store.add(many);
    expect(await store.listDocuments(scope)).toEqual([{ docId: "doc", chunks: 1201 }]);
  });

  it.each(["euclidean", "dotProduct"] as const)(
    "searches with %s similarity",
    async (similarity) => {
      const store = postgresStore({ pool, table: newTable(), similarity });
      await store.add([chunk("near#0", [1, 0, 0]), chunk("far#0", [0, 1, 0])]);
      const results = await store.search([1, 0, 0], 2, scope);
      expect(results.map((r) => r.docId)).toEqual(["near", "far"]);
      expect(results[0].score).toBeGreaterThan(results[1].score);
    },
  );

  it("does not create the table when autoCreate is off", async () => {
    const table = newTable();
    const store = postgresStore({ pool, table, autoCreate: false });
    await expect(store.add([chunk("a#0", [1, 0, 0])])).rejects.toThrow(/does not exist/);
    await store.ensureTable(3);
    await store.add([chunk("a#0", [1, 0, 0])]);
    expect(await store.listDocuments(scope)).toEqual([{ docId: "a", chunks: 1 }]);
  });

  it("rejects unsafe names, bad vectors and missing options", async () => {
    expect(() => postgresStore({ pool, table: 'x"; DROP TABLE y; --' })).toThrow(
      /Invalid table name/,
    );
    expect(() => postgresStore({ pool, schema: "1bad" })).toThrow(/Invalid schema name/);
    expect(() => postgresStore({})).toThrow(/connectionString/);
    const store = postgresStore({ pool, table: newTable() });
    await expect(store.add([chunk("a#0", [1, Number.NaN, 0])])).rejects.toThrow(
      /finite numbers/,
    );
  });
});

describe("postgresStore keywordSearch", () => {
  const catalog = [
    {
      docId: "alp2",
      text: "Alpine 2 Tent, SKU TNT-ALP2, rated to -20 °C.",
      metadata: { kind: "tent" },
    },
    {
      docId: "trl3",
      text: "Trailhead 3 Tent, SKU TNT-TRL3, three seasons.",
      metadata: { kind: "tent" },
    },
    {
      docId: "boot",
      text: "Ridge hiking boots, SKU BOT-RDG, waterproof.",
      metadata: { kind: "boot" },
    },
  ];

  it("finds exact codes and stemmed words, with vector scores", async () => {
    const table = newTable();
    const store = postgresStore({ pool, table });
    await createRAG({ embedder, llm, store }).ingest(catalog);
    const kw = async (text: string, filter?: Record<string, string>) =>
      (
        await store.keywordSearch?.(
          text,
          [1, 0.01, 0.01],
          5,
          { tenantId: "default" },
          {
            filter,
          },
        )
      )?.map((r) => r.docId);

    expect(await kw("TNT-TRL3")).toEqual(["trl3"]);
    expect(await kw("boot")).toEqual(["boot"]); // "boots" is stemmed to "boot"
    expect(await kw("tents")).toEqual(expect.arrayContaining(["alp2", "trl3"]));
    expect(await kw("tent waterproof")).toEqual([]); // every word must match
    expect(await kw("tent", { kind: "boot" })).toEqual([]);
    expect(await kw("the a of")).toEqual([]); // only stop words
    expect(await kw("'); DROP TABLE x; --")).toEqual([]);

    const [hit] =
      (await store.keywordSearch?.("TNT-ALP2", [1, 0.01, 0.01], 5, {
        tenantId: "default",
      })) ?? [];
    expect(hit.score).toBeGreaterThan(0.9);

    const { rows } = await db.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE tablename = $1 AND indexname LIKE '%text%'",
      [table],
    );
    expect(rows).toEqual([{ indexname: `${table}_text_idx` }]);
  });

  it("runs hybrid queries end to end", async () => {
    const rag = createRAG({
      embedder,
      llm,
      store: postgresStore({ pool, table: newTable() }),
      hybrid: true,
      topK: 2,
    });
    await rag.ingest(catalog);
    const answer = await rag.query("Is TNT-TRL3 a tent?");
    expect(answer.sources[0].docId).toBe("trl3");
    expect(answer.sources[0].keywordMatch).toBe(true);
  });

  it("uses the configured text search language", async () => {
    expect(
      tableDefinitionSql(3, { textSearchLanguage: "french" }).some((s) =>
        s.includes("to_tsvector('french'::regconfig, text)"),
      ),
    ).toBe(true);
    expect(() => postgresStore({ pool, textSearchLanguage: "x'; --" })).toThrow(
      /Invalid text search language/,
    );
  });
});

describe("postgres helpers", () => {
  it("converts distances to 0–1 scores like Atlas", () => {
    expect(distanceToScore(0, "cosine")).toBe(1);
    expect(distanceToScore(2, "cosine")).toBe(0);
    expect(distanceToScore(-1, "dotProduct")).toBe(1);
    expect(distanceToScore(0, "euclidean")).toBe(1);
    expect(distanceToScore(1, "euclidean")).toBe(0.5);
  });

  it("skips the HNSW index above 2,000 dimensions", () => {
    expect(tableDefinitionSql(1536).some((s) => s.includes("hnsw"))).toBe(true);
    expect(tableDefinitionSql(3072).some((s) => s.includes("hnsw"))).toBe(false);
    expect(() => tableDefinitionSql(0)).toThrow(/positive integer/);
  });

  it("gives a next step for common connection errors", () => {
    expect(pgConnectHint(new Error("getaddrinfo ENOTFOUND db.example.com"))).toMatch(
      /host was not found/,
    );
    expect(pgConnectHint(new Error("password authentication failed for user"))).toMatch(
      /URL-encoded/,
    );
    expect(
      pgConnectHint(new Error("self-signed certificate in certificate chain")),
    ).toMatch(/rejectUnauthorized/);
    expect(pgConnectHint(new Error("connect ETIMEDOUT"))).toMatch(/Session pooler/);
    expect(pgConnectHint(new Error("something else"))).toBe("");
    expect(
      pgConnectHint(new Error("(ENOTFOUND) tenant/user postgres.abc not found")),
    ).toMatch(/exact Session pooler host/);
    expect(
      pgConnectHint(new Error("connect ENETUNREACH 2a05::1:5432"), "db.abc.supabase.co"),
    ).toMatch(/needs IPv6/);
    expect(
      pgConnectHint(
        new Error("getaddrinfo ENOTFOUND x"),
        "aws-0-eu-central-1.pooler.supabase.com",
      ),
    ).toMatch(/host was not found/);
  });

  it("reports a connection failure without the password", async () => {
    const store = postgresStore({
      connectionString: "postgresql://user:supersecret@127.0.0.1:1/db",
    });
    const err = await store.listDocuments(scope).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/Could not connect to Postgres/);
    expect((err as Error).message).not.toMatch(/supersecret/);
    await store.close();
  });
});
