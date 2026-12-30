# Vector stores

The store keeps your passages and their vectors, and searches them. Use the database you already have:

| Store             | Import                         | Best for                                  |
| ----------------- | ------------------------------ | ----------------------------------------- |
| `memoryStore()`   | `@faresmekni/ragline/memory`   | tests, demos, trying things out           |
| `postgresStore()` | `@faresmekni/ragline/postgres` | PostgreSQL: Supabase, Neon, RDS, your own |
| `mongoStore()`    | `@faresmekni/ragline/mongodb`  | MongoDB Atlas                             |

All three support [hybrid search](/guide/hybrid-search), [metadata filters](/guide/querying#filter-by-metadata), the embedding cache and [tenants](/guide/multi-tenant). Scores use the same 0 to 1 scale everywhere, so one `minScore` works with every store.

## In memory

```ts
import { memoryStore } from "@faresmekni/ragline/memory";

const rag = createRAG({ embedder, store: memoryStore(), llm });
```

Everything is lost when the process stops. Use it to try Ragline, and in tests.

## PostgreSQL (pgvector)

Use the Postgres you already have: Supabase, Neon, AWS RDS, or your own server. Ragline enables the pgvector extension, and creates the table and an HNSW index on first use.

```bash
npm install pg
```

```ts
import { postgresStore } from "@faresmekni/ragline/postgres";

const rag = createRAG({
  embedder,
  store: postgresStore({ connectionString: process.env.DATABASE_URL }),
  llm,
});
```

Already have a `pg.Pool`? Pass it instead: `postgresStore({ pool })`.

| Option               | Default                                 |
| -------------------- | --------------------------------------- |
| `table`              | `ragline_chunks`                        |
| `schema`             | `public`                                |
| `similarity`         | `cosine` (or `dotProduct`, `euclidean`) |
| `ssl`                | passed to `pg`                          |
| `textSearchLanguage` | `english`, for hybrid search            |
| `autoCreate`         | `true`                                  |

Each passage is one row, with the tenant and chunk id as primary key and `metadata` as `jsonb`. Metadata filters work on any field with no setup: they use a GIN index.

**No permission to create tables?** Set `autoCreate: false` and run `await store.ensureTable(1536)` once from a setup script with an admin user. `tableDefinitionSql(1536)` gives you the exact SQL to run yourself. The number is your embedding model's vector size.

**Supabase:** copy the **Session pooler** connection string (Connect > Connection string). The direct connection needs IPv6, which many networks lack.

Embeddings over 2,000 dimensions are searched without an HNSW index: exact, but slower on large tables.

## MongoDB Atlas

Keep your vectors next to the rest of your data. Ragline creates the collection and the Atlas Vector Search index on first use, and waits until the index is ready. No clicking around in the Atlas UI.

```bash
npm install mongodb
```

```ts
import { mongoStore } from "@faresmekni/ragline/mongodb";

const rag = createRAG({
  embedder,
  store: mongoStore({ uri: process.env.MONGODB_URI, collection: "knowledge" }),
  llm,
});
```

Already have a `MongoClient`? Pass it instead: `mongoStore({ client, db: "app", collection: "knowledge" })`.

Each passage is one document:

```json
{
  "chunkId": "docs/handbook.md#4",
  "docId": "docs/handbook.md",
  "text": "Refunds are processed within 5 days...",
  "embedding": [0.013, -0.021],
  "metadata": { "source": "docs/handbook.md", "chunkIndex": 4 },
  "tenantId": "default",
  "createdAt": "2026-12-28T00:00:00Z",
  "updatedAt": "2026-12-28T00:00:00Z"
}
```

**Filter fields.** Declare the metadata fields you filter on, so they are added to the vector index. Ragline updates an existing index for you:

```ts
mongoStore({ uri, collection: "knowledge", filterFields: ["category", "inStock"] });
```

**No permission to create indexes?** Set `autoCreateIndex: false` and run `await store.ensureIndex(1536)` once from a setup script with an admin user (and `await store.ensureSearchIndex()` for hybrid search). To create the index in the Atlas UI instead, `vectorIndexDefinition(1536)` gives you the exact JSON.

**Network Access.** Atlas only accepts connections from IP addresses in your project's **Network Access** list. Add your own IP, not `0.0.0.0/0`.

::: warning Free cluster (M0) limit
A free Atlas cluster allows 3 search indexes in total. Each collection uses 1 for vector search, plus 1 with hybrid search. So a free cluster fits one collection with hybrid search, or three without.
:::

## Your own store

Implement the `VectorStore` interface: `add`, `search` and `deleteDocument`, plus optional methods for listing, caching and keyword search. See [Custom components](/guide/custom#vector-store).
