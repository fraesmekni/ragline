import { MongoClient } from "mongodb";
import type { Collection, Document, SearchIndexDescription } from "mongodb";
import type {
  Chunk,
  DocumentInfo,
  SearchOptions,
  SearchResult,
  StoreScope,
  VectorStore,
} from "../types";
import { redactSecrets } from "../errors";
import { keywordWords } from "../hybrid";
import { requireTenant } from "./scope";

/** How Atlas compares vectors. OpenAI embeddings are normalized, so cosine and dotProduct agree. */
export type VectorSimilarity = "cosine" | "dotProduct" | "euclidean";

export interface MongoStoreOptions {
  /**
   * Connection string, e.g. `process.env.MONGODB_URI`. Not needed if you pass
   * `client`. It is never logged or included in error messages.
   */
  uri?: string;
  /** An existing `MongoClient` to reuse, e.g. the one your app already has. */
  client?: MongoClient;
  /**
   * Database name.
   * @default the database in the connection string, or "ragline"
   */
  db?: string;
  /** Collection that holds the chunks, one document per chunk. */
  collection: string;
  /**
   * Name of the Atlas Vector Search index.
   * @default "ragline_vector_index"
   */
  indexName?: string;
  /**
   * Similarity function used by the index.
   * @default "cosine"
   */
  similarity?: VectorSimilarity;
  /**
   * Name of the Atlas Search index used by hybrid search. It is created on
   * the first hybrid query.
   * @default "ragline_search_index"
   */
  searchIndexName?: string;
  /**
   * Atlas Search analyzer for the chunk text in hybrid search, i.e. how words
   * are split and stemmed: "lucene.english", "lucene.french", "lucene.standard"...
   * @default "lucene.english"
   */
  textAnalyzer?: string;
  /**
   * Create the collection and the search indexes automatically when they do
   * not exist, and wait until they are ready. Turn it off if your app's
   * database user may not create indexes, and run `ensureIndex()` (and
   * `ensureSearchIndex()` for hybrid search) from a setup script instead.
   * @default true
   */
  autoCreateIndex?: boolean;
  /**
   * Metadata fields you want to filter on in `query(q, { filter })`, e.g.
   * `["category", "inStock"]`. Atlas can only filter on fields declared in the
   * vector index; Ragline adds them for you, and updates an existing index
   * when you add a field here.
   * @default []
   */
  filterFields?: string[];
  /**
   * Candidates Atlas considers per result. Higher is more accurate and slower.
   * @default 20
   */
  candidatesPerResult?: number;
  /**
   * How long to wait for a new index to become queryable, in milliseconds.
   * @default 180_000
   */
  indexTimeoutMs?: number;
}

/**
 * Atlas caps search indexes (vector and text together) per cluster tier: 3 on
 * free M0 clusters. Turns that refusal into an error that says what to do.
 */
export function explainIndexLimit(err: unknown, name: string): unknown {
  const message = err instanceof Error ? err.message : String(err);
  if (!/maximum number of (FTS|search) indexes/i.test(message)) return err;
  return new Error(
    `Atlas refused to create the search index "${name}": this cluster has reached ` +
      `its search index limit (3 on free M0 clusters, vector and text indexes ` +
      `together). Delete unused search indexes in Atlas, or use a larger cluster. ` +
      `Deleted indexes can take a minute to free their slot.`,
    { cause: err },
  );
}

/** A vector store backed by MongoDB Atlas Vector Search. */
export interface MongoVectorStore extends VectorStore {
  /**
   * Creates the collection and the vector search index if they are missing,
   * then waits until the index can be queried. Safe to call many times.
   */
  ensureIndex(dimensions: number): Promise<void>;
  /**
   * Creates the Atlas Search index used by hybrid search if it is missing, or
   * adds new filter fields to it, then waits until it can be queried.
   */
  ensureSearchIndex(): Promise<void>;
  /** Full-text search for hybrid queries: chunks that contain every word of `text`. */
  keywordSearch(
    text: string,
    embedding: number[],
    topK: number,
    scope: StoreScope,
    options?: SearchOptions,
  ): Promise<SearchResult[]>;
  /** Lists the stored documents of one tenant, sorted by `docId`, with chunk counts. */
  listDocuments(scope: StoreScope): Promise<DocumentInfo[]>;
  /** Closes the connection, if this store opened it (not a `client` you passed in). */
  close(): Promise<void>;
}

/** The shape of one chunk document in MongoDB. */
export interface MongoChunkDocument {
  /** The chunk id, unique within a tenant: `${docId}#${index}`. */
  chunkId: string;
  docId: string;
  text: string;
  embedding: number[];
  metadata: Record<string, unknown>;
  tenantId: string;
  /** Hash of the embedder id and the text, for the embedding cache. */
  contentHash?: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * The Atlas Vector Search index definition Ragline uses. Exported so you can
 * also create the index by hand, in the Atlas UI or with `mongosh`.
 */
export function vectorIndexDefinition(
  dimensions: number,
  similarity: VectorSimilarity = "cosine",
  filterFields: string[] = [],
): Document {
  return {
    fields: [
      { type: "vector", path: "embedding", numDimensions: dimensions, similarity },
      { type: "filter", path: "tenantId" },
      { type: "filter", path: "docId" },
      ...filterFields.map((f) => ({ type: "filter", path: `metadata.${f}` })),
    ],
  };
}

/**
 * The Atlas Search index definition used by hybrid search: full-text on the
 * chunk text, plus the tenant and filter fields. Exported so you can also
 * create the index by hand.
 */
export function searchIndexDefinition(
  filterFields: string[] = [],
  analyzer = "lucene.english",
): Document {
  const filterTypes = [{ type: "token" }, { type: "number" }, { type: "boolean" }];
  return {
    mappings: {
      dynamic: false,
      fields: {
        text: { type: "string", analyzer },
        tenantId: { type: "token" },
        ...(filterFields.length > 0
          ? {
              metadata: {
                type: "document",
                fields: Object.fromEntries(filterFields.map((f) => [f, filterTypes])),
              },
            }
          : {}),
      },
    },
  };
}

/** Similarity of two vectors on the 0 to 1 scale Atlas Vector Search reports. */
export function vectorScore(
  a: number[],
  b: number[],
  similarity: VectorSimilarity,
): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
    distance += (a[i] - b[i]) ** 2;
  }
  if (similarity === "euclidean") return 1 / (1 + Math.sqrt(distance));
  if (similarity === "dotProduct") return (1 + dot) / 2;
  if (normA === 0 || normB === 0) return 0;
  return (1 + dot / Math.sqrt(normA * normB)) / 2;
}

/** Most words one keyword search sends to Atlas. */
const MAX_KEYWORDS = 32;

function checkFilterFields(fields: string[]): string[] {
  for (const f of fields) {
    if (typeof f !== "string" || !f || f.startsWith("$") || f.includes(".")) {
      throw new Error(
        `Invalid filter field "${String(f)}": use a plain metadata field name, without "$" or ".".`,
      );
    }
  }
  return [...new Set(fields)];
}

/** Turns a metadata filter into the `filter` of a `$vectorSearch` stage. */
function vectorSearchFilter(tenantId: string, filter: SearchOptions["filter"]): Document {
  const tenant = { tenantId: { $eq: tenantId } };
  const clauses = Object.entries(filter ?? {}).map(([key, value]) => ({
    [`metadata.${key}`]: Array.isArray(value) ? { $in: value } : { $eq: value },
  }));
  return clauses.length === 0 ? tenant : { $and: [tenant, ...clauses] };
}

const MAX_CANDIDATES = 10_000;

/**
 * Copies metadata into a form that is safe to store. Keys that start with "$"
 * or contain "." are rejected, because MongoDB treats them as operators or
 * paths. Values that are not plain JSON data (functions, symbols) are rejected.
 */
export function sanitizeMetadata(value: unknown, path = "metadata"): unknown {
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
    return value;
  }
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value))
    return value.map((v, i) => sanitizeMetadata(v, `${path}[${i}]`));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      if (key.startsWith("$") || key.includes(".")) {
        throw new Error(
          `Invalid key "${key}" in ${path}: keys cannot start with "$" or contain ".".`,
        );
      }
      if (v !== undefined) out[key] = sanitizeMetadata(v, `${path}.${key}`);
    }
    return out;
  }
  throw new Error(`Unsupported value of type ${typeof value} in ${path}.`);
}

/** Minimal view of the collection the store needs. Lets tests use a fake. */
export type ChunkCollection = Pick<
  Collection<MongoChunkDocument>,
  | "bulkWrite"
  | "deleteMany"
  | "aggregate"
  | "find"
  | "createIndexes"
  | "listSearchIndexes"
  | "createSearchIndex"
  | "updateSearchIndex"
>;

/**
 * Regular indexes for the store's own lookups. Without them, every upsert,
 * delete and cache lookup would scan the whole collection.
 */
export const CHUNK_INDEXES = [
  { key: { tenantId: 1, chunkId: 1 }, name: "ragline_chunk", unique: true },
  { key: { tenantId: 1, docId: 1 }, name: "ragline_doc" },
  { key: { tenantId: 1, contentHash: 1 }, name: "ragline_hash" },
] as const;

export interface MongoStoreInternals {
  getCollection(): Promise<ChunkCollection>;
  createCollection(): Promise<void>;
  close(): Promise<void>;
  /** Waits between index status checks. Overridable so tests run fast. */
  sleep?(ms: number): Promise<void>;
}

/** Builds the store on top of a collection getter. `mongoStore()` is the public entry point. */
export function createMongoStore(
  internals: MongoStoreInternals,
  opts: Omit<MongoStoreOptions, "uri" | "client" | "db" | "collection">,
): MongoVectorStore {
  const indexName = opts.indexName ?? "ragline_vector_index";
  const similarity = opts.similarity ?? "cosine";
  const autoCreate = opts.autoCreateIndex ?? true;
  const perResult = opts.candidatesPerResult ?? 20;
  const timeoutMs = opts.indexTimeoutMs ?? 180_000;
  const filterFields = checkFilterFields(opts.filterFields ?? []);
  const searchIndexName = opts.searchIndexName ?? "ragline_search_index";
  const analyzer = opts.textAnalyzer ?? "lucene.english";
  let indexReady: Promise<void> | undefined;
  let searchIndexReady: Promise<void> | undefined;

  function checkFilterKeys(filter: SearchOptions["filter"]): void {
    for (const key of Object.keys(filter ?? {})) {
      if (!filterFields.includes(key)) {
        throw new Error(
          `Cannot filter on "${key}": Atlas only filters on indexed fields. Add it to ` +
            `mongoStore({ filterFields: [${JSON.stringify(key)}] }).`,
        );
      }
    }
  }

  /** Creates a search index, explaining the free-tier limit if Atlas refuses. */
  async function createIndex(
    col: ChunkCollection,
    desc: SearchIndexDescription,
  ): Promise<void> {
    try {
      await col.createSearchIndex(desc);
    } catch (err) {
      throw explainIndexLimit(err, desc.name ?? "");
    }
  }

  async function findSearchIndex(
    col: ChunkCollection,
    name: string,
  ): Promise<Document | undefined> {
    try {
      const found = await col.listSearchIndexes(name).toArray();
      return found[0];
    } catch (err) {
      if (isNamespaceNotFound(err)) return undefined;
      throw err;
    }
  }

  /** Polls until the index can be queried, and is not rebuilding. */
  async function waitUntilReady(
    col: ChunkCollection,
    name: string,
    index: Document | undefined,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    // Atlas keeps serving the old index while it rebuilds, so wait for READY too.
    while (!isReady(index)) {
      if (index?.status === "FAILED") {
        throw new Error(`Atlas reports the search index "${name}" as FAILED.`);
      }
      if (Date.now() > deadline) {
        throw new Error(
          `The search index "${name}" was not ready after ${timeoutMs} ms. ` +
            `Check its status in Atlas, then try again.`,
        );
      }
      await (internals.sleep ?? sleep)(2000);
      index = await findSearchIndex(col, name);
    }
  }

  /** Creates the Atlas Search index for hybrid search, or adds new filter fields to it. */
  async function ensureSearch(): Promise<void> {
    const col = await internals.getCollection();
    let index = await findSearchIndex(col, searchIndexName);
    if (index) {
      const mapped = Object.keys(
        (index.latestDefinition?.mappings?.fields?.metadata?.fields as
          Document | undefined) ?? {},
      );
      const missing = filterFields.filter((f) => !mapped.includes(f));
      if (missing.length > 0) {
        await col.updateSearchIndex(
          searchIndexName,
          searchIndexDefinition([...new Set([...mapped, ...filterFields])], analyzer),
        );
        index = undefined; // wait for the rebuilt index below
      }
    } else {
      await internals.createCollection();
      await createIndex(col, {
        name: searchIndexName,
        type: "search",
        definition: searchIndexDefinition(filterFields, analyzer),
      });
    }
    await waitUntilReady(col, searchIndexName, index);
  }

  function ensureSearchOnce(): Promise<void> {
    searchIndexReady ??= ensureSearch().catch((err: unknown) => {
      searchIndexReady = undefined; // let a later call retry
      throw err;
    });
    return searchIndexReady;
  }

  async function findIndex(col: ChunkCollection): Promise<Document | undefined> {
    try {
      const found = await col.listSearchIndexes(indexName).toArray();
      return found[0];
    } catch (err) {
      // The collection does not exist yet: there is no index either.
      if (isNamespaceNotFound(err)) return undefined;
      throw err;
    }
  }

  async function ensure(dimensions: number): Promise<void> {
    if (!Number.isInteger(dimensions) || dimensions < 1) {
      throw new Error(`Vector dimensions must be a positive integer, got ${dimensions}.`);
    }
    const col = await internals.getCollection();
    let index = await findIndex(col);

    if (index) {
      const fields = (index.latestDefinition?.fields as Document[] | undefined) ?? [];
      const vector = fields.find((f) => f.type === "vector");
      if (vector && vector.numDimensions !== dimensions) {
        throw new Error(
          `The index "${indexName}" expects ${vector.numDimensions}-dimension vectors, ` +
            `but the embedder produces ${dimensions}. Use a new collection, or drop ` +
            `the index, when you change embedding model.`,
        );
      }
      // New filter fields: update the index, keeping the filters it already has.
      const paths = new Set(fields.filter((f) => f.type === "filter").map((f) => f.path));
      const missing = filterFields.filter((f) => !paths.has(`metadata.${f}`));
      if (missing.length > 0) {
        const kept = [...paths]
          .filter((p): p is string => typeof p === "string" && p.startsWith("metadata."))
          .map((p) => p.slice("metadata.".length));
        await col.updateSearchIndex(
          indexName,
          vectorIndexDefinition(
            dimensions,
            (vector?.similarity as VectorSimilarity | undefined) ?? similarity,
            [...new Set([...kept, ...filterFields])],
          ),
        );
        index = undefined; // wait for the rebuilt index below
      }
    } else {
      await internals.createCollection();
      await createIndex(col, {
        name: indexName,
        type: "vectorSearch",
        definition: vectorIndexDefinition(dimensions, similarity, filterFields),
      });
    }

    // Creating an index that already exists with the same options is a no-op.
    await col.createIndexes(CHUNK_INDEXES.map((i) => ({ ...i })));

    const deadline = Date.now() + timeoutMs;
    // Atlas keeps serving the old index while it rebuilds, so wait for READY too.
    while (!isReady(index)) {
      if (index?.status === "FAILED") {
        throw new Error(`Atlas reports the vector index "${indexName}" as FAILED.`);
      }
      if (Date.now() > deadline) {
        throw new Error(
          `The vector index "${indexName}" was not ready after ${timeoutMs} ms. ` +
            `Check its status in Atlas, then try again.`,
        );
      }
      await (internals.sleep ?? sleep)(2000);
      index = await findIndex(col);
    }
  }

  function ensureOnce(dimensions: number): Promise<void> {
    indexReady ??= ensure(dimensions).catch((err: unknown) => {
      indexReady = undefined; // let a later call retry
      throw err;
    });
    return indexReady;
  }

  return {
    ensureIndex: ensureOnce,
    ensureSearchIndex: ensureSearchOnce,

    async add(chunks: Chunk[]): Promise<void> {
      if (chunks.length === 0) return;
      const now = new Date();
      const ops = chunks.map((chunk) => {
        const tenantId = requireTenant(chunk);
        if (!chunk.embedding) throw new Error(`Chunk "${chunk.id}" has no embedding.`);
        return {
          updateOne: {
            filter: { tenantId, chunkId: chunk.id },
            update: {
              $set: {
                docId: chunk.docId,
                text: chunk.text,
                embedding: chunk.embedding,
                metadata: sanitizeMetadata(chunk.metadata ?? {}) as Record<
                  string,
                  unknown
                >,
                ...(chunk.contentHash ? { contentHash: chunk.contentHash } : {}),
                updatedAt: now,
              },
              $setOnInsert: { createdAt: now },
            },
            upsert: true,
          },
        };
      });
      const dims = chunks[0].embedding?.length ?? 0;
      if (autoCreate) await ensureOnce(dims);
      const col = await internals.getCollection();
      await col.bulkWrite(ops, { ordered: false });
    },

    async search(
      embedding: number[],
      topK: number,
      scope: StoreScope,
      options: SearchOptions = {},
    ): Promise<SearchResult[]> {
      const tenantId = requireTenant(scope);
      checkFilterKeys(options.filter);
      if (autoCreate) await ensureOnce(embedding.length);
      const col = await internals.getCollection();
      const docs = await col
        .aggregate([
          {
            $vectorSearch: {
              index: indexName,
              path: "embedding",
              queryVector: embedding,
              numCandidates: Math.min(Math.max(topK * perResult, 100), MAX_CANDIDATES),
              limit: topK,
              filter: vectorSearchFilter(tenantId, options.filter),
            },
          },
          { $project: { embedding: 0, score: { $meta: "vectorSearchScore" } } },
        ])
        .toArray();

      return docs.map((d) => ({
        id: d.chunkId as string,
        docId: d.docId as string,
        text: d.text as string,
        metadata: d.metadata as Record<string, unknown>,
        tenantId: d.tenantId as string,
        score: d.score as number,
      }));
    },

    async keywordSearch(
      text: string,
      embedding: number[],
      topK: number,
      scope: StoreScope,
      options: SearchOptions = {},
    ): Promise<SearchResult[]> {
      const tenantId = requireTenant(scope);
      checkFilterKeys(options.filter);
      const words = [...new Set(keywordWords(text))].slice(0, MAX_KEYWORDS);
      if (words.length === 0) return [];
      if (autoCreate) await ensureSearchOnce();
      const col = await internals.getCollection();
      const docs = await col
        .aggregate([
          {
            $search: {
              index: searchIndexName,
              compound: {
                // One clause per word: a chunk must contain every word.
                must: words.map((query) => ({ text: { query, path: "text" } })),
                filter: [
                  { equals: { path: "tenantId", value: tenantId } },
                  ...Object.entries(options.filter ?? {}).map(([key, value]) => ({
                    in: {
                      path: `metadata.${key}`,
                      value: Array.isArray(value) ? value : [value],
                    },
                  })),
                ],
              },
            },
          },
          { $limit: topK },
          { $project: { _id: 0, createdAt: 0, updatedAt: 0, contentHash: 0 } },
        ])
        .toArray();
      return docs.map((d) => ({
        id: d.chunkId as string,
        docId: d.docId as string,
        text: d.text as string,
        metadata: d.metadata as Record<string, unknown>,
        tenantId: d.tenantId as string,
        score: Array.isArray(d.embedding)
          ? vectorScore(embedding, d.embedding as number[], similarity)
          : 0,
      }));
    },

    async findEmbeddings(
      hashes: string[],
      scope: StoreScope,
    ): Promise<Map<string, number[]>> {
      const tenantId = requireTenant(scope);
      const found = new Map<string, number[]>();
      if (hashes.length === 0) return found;
      const col = await internals.getCollection();
      // Look up in slices, so a huge ingest never builds one enormous query.
      for (let i = 0; i < hashes.length; i += 1000) {
        const docs = await col
          .find(
            { tenantId, contentHash: { $in: hashes.slice(i, i + 1000) } },
            { projection: { _id: 0, contentHash: 1, embedding: 1 } },
          )
          .toArray();
        for (const d of docs) {
          if (d.contentHash && Array.isArray(d.embedding))
            found.set(d.contentHash, d.embedding);
        }
      }
      return found;
    },

    async listDocuments(scope: StoreScope): Promise<DocumentInfo[]> {
      const tenantId = requireTenant(scope);
      const col = await internals.getCollection();
      const rows = await col
        .aggregate([
          { $match: { tenantId } },
          { $group: { _id: "$docId", chunks: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ])
        .toArray();
      return rows.map((r) => ({ docId: r._id as string, chunks: r.chunks as number }));
    },

    async deleteDocument(docId: string, scope: StoreScope): Promise<void> {
      const tenantId = requireTenant(scope);
      const col = await internals.getCollection();
      await col.deleteMany({ tenantId, docId });
    },

    close: internals.close,
  };
}

/** Queryable, and not still building a new version of its definition. */
function isReady(index: Document | undefined): boolean {
  return (
    index?.queryable === true && index.status !== "PENDING" && index.status !== "BUILDING"
  );
}

function isNamespaceNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    ((err as { code?: unknown }).code === 26 ||
      (err as { codeName?: unknown }).codeName === "NamespaceNotFound")
  );
}

/** The database named in a connection string, e.g. "app" in "mongodb+srv://host/app?x=1". */
export function dbFromUri(uri: string): string | undefined {
  const match = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/.exec(uri);
  return match ? decodeURIComponent(match[1]) : undefined;
}

/** A next step for the connection errors people hit most often. */
export function connectHint(err: unknown): string {
  const message = String((err as Error)?.message ?? err);
  if (/ENOTFOUND|querySrv/i.test(message)) {
    return " (the cluster address was not found: copy the full connection string from Atlas > Connect > Drivers)";
  }
  if (/auth|bad auth|authentication/i.test(message)) {
    return " (check the database user and password; special characters in the password must be URL-encoded)";
  }
  if (/timed out|Server selection|ETIMEDOUT|ECONNREFUSED/i.test(message)) {
    return " (is your current IP address in the Atlas Network Access list?)";
  }
  return "";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A vector store backed by MongoDB Atlas Vector Search. It creates the
 * collection and the search index for you on first use.
 *
 * @example
 * const store = mongoStore({ uri: process.env.MONGODB_URI, collection: "knowledge" });
 */
export function mongoStore(opts: MongoStoreOptions): MongoVectorStore {
  if (!opts.collection) throw new Error("mongoStore needs a collection name.");
  if (!opts.client && !opts.uri) {
    throw new Error("mongoStore needs a uri (e.g. process.env.MONGODB_URI) or a client.");
  }

  const ownsClient = !opts.client;
  // The driver reports "test" when the URI names no database, so read it ourselves.
  const dbName = opts.db ?? (opts.uri ? dbFromUri(opts.uri) : undefined) ?? "ragline";
  const client = opts.client ?? new MongoClient(opts.uri as string);
  let connected: Promise<MongoClient> | undefined;

  async function db() {
    connected ??= client.connect().catch((err: unknown) => {
      connected = undefined;
      // Driver errors do not include the password, but keep the URI out entirely.
      throw new Error(
        redactSecrets(
          `Could not connect to MongoDB: ${(err as Error).message}${connectHint(err)}`,
        ),
        { cause: err },
      );
    });
    return (await connected).db(dbName);
  }

  return createMongoStore(
    {
      async getCollection() {
        return (await db()).collection<MongoChunkDocument>(opts.collection);
      },
      async createCollection() {
        try {
          await (await db()).createCollection(opts.collection);
        } catch (err) {
          // 48 = NamespaceExists: someone already created it, which is fine.
          if ((err as { code?: unknown }).code !== 48) throw err;
        }
      },
      async close() {
        if (ownsClient && connected) await client.close();
        connected = undefined;
      },
    },
    opts,
  );
}
