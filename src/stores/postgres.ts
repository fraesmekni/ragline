import { redactSecrets } from "../errors";
import type {
  Chunk,
  DocumentInfo,
  SearchOptions,
  SearchResult,
  StoreScope,
  VectorStore,
} from "../types";
import { requireTenant } from "./scope";

export type PgSimilarity = "cosine" | "dotProduct" | "euclidean";

/**
 * Anything that runs a parameterized query: a `pg.Pool`, a `pg.Client`, or a
 * compatible driver such as PGlite.
 */
export interface PgQueryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface PostgresStoreOptions {
  /**
   * Connection string, e.g. `process.env.DATABASE_URL`. Not needed if you pass
   * `pool`. It is never logged or included in error messages.
   */
  connectionString?: string;
  /** An existing `pg.Pool` (or client) to reuse, e.g. the one your app already has. */
  pool?: PgQueryable;
  /**
   * TLS options for the connection Ragline opens, passed to `pg` as is, e.g.
   * `{ rejectUnauthorized: false }`. Most hosts also accept `?sslmode=require`
   * in the connection string.
   */
  ssl?: boolean | Record<string, unknown>;
  /**
   * Table that holds the chunks, one row per chunk.
   * @default "ragline_chunks"
   */
  table?: string;
  /**
   * Schema of the table.
   * @default "public"
   */
  schema?: string;
  /**
   * Similarity used for search and for the HNSW index.
   * @default "cosine"
   */
  similarity?: PgSimilarity;
  /**
   * Postgres text search configuration for hybrid search, i.e. the language
   * used to split and stem words: "english", "french", "simple" (no stemming)...
   * @default "english"
   */
  textSearchLanguage?: string;
  /**
   * Create the pgvector extension, the table and its indexes when they do not
   * exist. Turn it off if your app's database user may not create tables, and
   * run `ensureTable()` from a setup script instead.
   * @default true
   */
  autoCreate?: boolean;
}

/** A vector store backed by PostgreSQL with the pgvector extension. */
export interface PostgresVectorStore extends VectorStore {
  /**
   * Creates the pgvector extension, the table and its indexes if they are
   * missing. Safe to call many times.
   */
  ensureTable(dimensions: number): Promise<void>;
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
  /** Closes the connection pool, if this store opened it (not a `pool` you passed in). */
  close(): Promise<void>;
}

/** HNSW indexes on the `vector` type support up to 2,000 dimensions. */
const MAX_HNSW_DIMENSIONS = 2000;
/** Rows per INSERT, well under Postgres's 65,535 parameters per statement. */
const ROWS_PER_INSERT = 500;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,47}$/;

const OPERATORS: Record<PgSimilarity, { op: string; opclass: string }> = {
  cosine: { op: "<=>", opclass: "vector_cosine_ops" },
  dotProduct: { op: "<#>", opclass: "vector_ip_ops" },
  euclidean: { op: "<->", opclass: "vector_l2_ops" },
};

/**
 * Turns a pgvector distance into a 0 to 1 score, the same scale as Atlas
 * Vector Search and the in-memory store, so one `minScore` works everywhere.
 */
export function distanceToScore(distance: number, similarity: PgSimilarity): number {
  if (similarity === "cosine") return 1 - distance / 2; // (1 + cos) / 2
  if (similarity === "dotProduct") return (1 - distance) / 2; // <#> is the negative dot product
  return 1 / (1 + distance);
}

function checkIdentifier(kind: string, name: string): string {
  if (!IDENTIFIER.test(name)) {
    throw new Error(
      `Invalid ${kind} name "${name}": use letters, digits and "_", starting with a letter, ` +
        "at most 48 characters.",
    );
  }
  return name;
}

/** "[0.1,0.2]", the text form pgvector reads and writes. */
function toVector(embedding: number[]): string {
  for (const v of embedding) {
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new Error("Embeddings must contain only finite numbers.");
    }
  }
  return `[${embedding.join(",")}]`;
}

function parseVector(value: unknown): number[] | undefined {
  if (Array.isArray(value)) return value as number[];
  if (typeof value !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as number[]) : undefined;
  } catch {
    return undefined;
  }
}

function parseJson(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return (value as Record<string, unknown> | null) ?? {};
}

/**
 * Builds the metadata part of the WHERE clause, as `@>` containment tests the
 * GIN index can use. A filter value matches a scalar field or any item of an
 * array field; a list of values means "any of these".
 */
function filterSql(filter: SearchOptions["filter"], params: unknown[]): string {
  const clauses: string[] = [];
  for (const [key, value] of Object.entries(filter ?? {})) {
    const values = Array.isArray(value) ? value : [value];
    const tests = values.flatMap((v) => {
      params.push(JSON.stringify({ [key]: v }), JSON.stringify({ [key]: [v] }));
      return [
        `metadata @> $${params.length - 1}::jsonb`,
        `metadata @> $${params.length}::jsonb`,
      ];
    });
    clauses.push(`(${tests.join(" OR ")})`);
  }
  return clauses.map((c) => ` AND ${c}`).join("");
}

/**
 * The full-text expression for hybrid search. The query must use exactly the
 * same expression as the index, or Postgres cannot use the index.
 */
function tsvector(language = "english"): string {
  return `to_tsvector('${checkIdentifier("text search language", language)}'::regconfig, text)`;
}

/** The SQL Ragline runs to set up the table. Exported so you can run it yourself. */
export function tableDefinitionSql(
  dimensions: number,
  opts: {
    table?: string;
    schema?: string;
    similarity?: PgSimilarity;
    textSearchLanguage?: string;
  } = {},
): string[] {
  if (!Number.isInteger(dimensions) || dimensions < 1) {
    throw new Error(`Vector dimensions must be a positive integer, got ${dimensions}.`);
  }
  const table = checkIdentifier("table", opts.table ?? "ragline_chunks");
  const schema = checkIdentifier("schema", opts.schema ?? "public");
  const t = `"${schema}"."${table}"`;
  const sql = [
    `CREATE TABLE IF NOT EXISTS ${t} (
  tenant_id text NOT NULL,
  chunk_id text NOT NULL,
  doc_id text NOT NULL,
  text text NOT NULL,
  embedding vector(${dimensions}) NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}',
  content_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, chunk_id)
)`,
    `CREATE INDEX IF NOT EXISTS "${table}_doc_idx" ON ${t} (tenant_id, doc_id)`,
    `CREATE INDEX IF NOT EXISTS "${table}_hash_idx" ON ${t} (tenant_id, content_hash)`,
    `CREATE INDEX IF NOT EXISTS "${table}_metadata_idx" ON ${t} USING gin (metadata jsonb_path_ops)`,
    `CREATE INDEX IF NOT EXISTS "${table}_text_idx" ON ${t} USING gin (${tsvector(opts.textSearchLanguage)})`,
  ];
  if (dimensions <= MAX_HNSW_DIMENSIONS) {
    const { opclass } = OPERATORS[opts.similarity ?? "cosine"];
    sql.push(
      `CREATE INDEX IF NOT EXISTS "${table}_embedding_idx" ON ${t} USING hnsw (embedding ${opclass})`,
    );
  }
  return sql;
}

export interface PostgresStoreInternals {
  getPool(): Promise<PgQueryable>;
  close(): Promise<void>;
}

/** Builds the store on top of a pool getter. `postgresStore()` is the public entry point. */
export function createPostgresStore(
  internals: PostgresStoreInternals,
  opts: Pick<
    PostgresStoreOptions,
    "table" | "schema" | "similarity" | "autoCreate" | "textSearchLanguage"
  >,
): PostgresVectorStore {
  const table = checkIdentifier("table", opts.table ?? "ragline_chunks");
  const schema = checkIdentifier("schema", opts.schema ?? "public");
  const similarity = opts.similarity ?? "cosine";
  if (!(similarity in OPERATORS)) {
    throw new Error(`Unknown similarity "${String(similarity)}".`);
  }
  const autoCreate = opts.autoCreate ?? true;
  const language = checkIdentifier(
    "text search language",
    opts.textSearchLanguage ?? "english",
  );
  const t = `"${schema}"."${table}"`;
  const { op } = OPERATORS[similarity];
  let tableReady: Promise<void> | undefined;

  function toResult(r: Record<string, unknown>): SearchResult {
    return {
      id: r.chunk_id as string,
      docId: r.doc_id as string,
      text: r.text as string,
      metadata: parseJson(r.metadata),
      tenantId: r.tenant_id as string,
      score: distanceToScore(Number(r.distance), similarity),
    };
  }

  async function query(text: string, values?: unknown[]) {
    const pool = await internals.getPool();
    return pool.query(text, values);
  }

  /** The vector size of the existing table, or undefined if there is no table. */
  async function existingDimensions(): Promise<number | undefined> {
    const { rows } = await query(
      `SELECT a.atttypmod AS dims FROM pg_attribute a
       WHERE a.attrelid = to_regclass($1) AND a.attname = 'embedding' AND NOT a.attisdropped`,
      [t],
    );
    return rows.length === 0 ? undefined : Number(rows[0].dims);
  }

  async function ensure(dimensions: number): Promise<void> {
    const current = await existingDimensions();
    if (current !== undefined && current > 0 && current !== dimensions) {
      throw new Error(
        `The table ${schema}.${table} stores ${current}-dimension vectors, but the embedder ` +
          `produces ${dimensions}. Use a new table when you change embedding model.`,
      );
    }
    try {
      await query("CREATE EXTENSION IF NOT EXISTS vector");
    } catch (err) {
      throw new Error(
        `Could not enable pgvector: ${(err as Error).message}. Enable the "vector" ` +
          "extension in your database (on Supabase: Database > Extensions).",
        { cause: err },
      );
    }
    for (const sql of tableDefinitionSql(dimensions, {
      table,
      schema,
      similarity,
      textSearchLanguage: language,
    })) {
      await query(sql);
    }
  }

  function ensureOnce(dimensions: number): Promise<void> {
    tableReady ??= ensure(dimensions).catch((err: unknown) => {
      tableReady = undefined; // let a later call retry
      throw err;
    });
    return tableReady;
  }

  return {
    ensureTable: ensureOnce,

    async add(chunks: Chunk[]): Promise<void> {
      if (chunks.length === 0) return;
      const rows = chunks.map((chunk) => {
        const tenantId = requireTenant(chunk);
        if (!chunk.embedding) throw new Error(`Chunk "${chunk.id}" has no embedding.`);
        return [
          tenantId,
          chunk.id,
          chunk.docId,
          chunk.text,
          toVector(chunk.embedding),
          JSON.stringify(chunk.metadata ?? {}),
          chunk.contentHash ?? null,
        ];
      });
      if (autoCreate) await ensureOnce(chunks[0].embedding?.length ?? 0);
      for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
        const batch = rows.slice(i, i + ROWS_PER_INSERT);
        const params: unknown[] = [];
        const values = batch.map((row) => {
          const start = params.length;
          params.push(...row);
          return `($${start + 1}, $${start + 2}, $${start + 3}, $${start + 4}, $${start + 5}::vector, $${start + 6}::jsonb, $${start + 7})`;
        });
        await query(
          `INSERT INTO ${t} (tenant_id, chunk_id, doc_id, text, embedding, metadata, content_hash)
           VALUES ${values.join(", ")}
           ON CONFLICT (tenant_id, chunk_id) DO UPDATE SET
             doc_id = EXCLUDED.doc_id, text = EXCLUDED.text, embedding = EXCLUDED.embedding,
             metadata = EXCLUDED.metadata, content_hash = EXCLUDED.content_hash,
             updated_at = now()`,
          params,
        );
      }
    },

    async search(
      embedding: number[],
      topK: number,
      scope: StoreScope,
      options: SearchOptions = {},
    ): Promise<SearchResult[]> {
      const tenantId = requireTenant(scope);
      if (autoCreate) await ensureOnce(embedding.length);
      const params: unknown[] = [toVector(embedding), tenantId];
      const where = filterSql(options.filter, params);
      params.push(topK);
      const { rows } = await query(
        `SELECT chunk_id, doc_id, text, metadata, tenant_id, embedding ${op} $1::vector AS distance
         FROM ${t}
         WHERE tenant_id = $2${where}
         ORDER BY embedding ${op} $1::vector
         LIMIT $${params.length}`,
        params,
      );
      return rows.map(toResult);
    },

    async keywordSearch(
      text: string,
      embedding: number[],
      topK: number,
      scope: StoreScope,
      options: SearchOptions = {},
    ): Promise<SearchResult[]> {
      const tenantId = requireTenant(scope);
      if (autoCreate) await ensureOnce(embedding.length);
      const params: unknown[] = [toVector(embedding), tenantId, text];
      const where = filterSql(options.filter, params);
      params.push(topK);
      // plainto_tsquery: every word must match, and the text is never parsed as operators.
      const words = `plainto_tsquery('${language}'::regconfig, $3)`;
      const { rows } = await query(
        `SELECT chunk_id, doc_id, text, metadata, tenant_id, embedding ${op} $1::vector AS distance
         FROM ${t}
         WHERE tenant_id = $2 AND ${tsvector(language)} @@ ${words}${where}
         ORDER BY ts_rank_cd(${tsvector(language)}, ${words}) DESC
         LIMIT $${params.length}`,
        params,
      );
      return rows.map(toResult);
    },

    async findEmbeddings(
      hashes: string[],
      scope: StoreScope,
    ): Promise<Map<string, number[]>> {
      const tenantId = requireTenant(scope);
      const found = new Map<string, number[]>();
      if (hashes.length === 0 || (await existingDimensions()) === undefined) return found;
      // Look up in slices, so a huge ingest never builds one enormous query.
      for (let i = 0; i < hashes.length; i += 1000) {
        const { rows } = await query(
          `SELECT content_hash, embedding::text AS embedding FROM ${t}
           WHERE tenant_id = $1 AND content_hash = ANY($2::text[])`,
          [tenantId, hashes.slice(i, i + 1000)],
        );
        for (const r of rows) {
          const vector = parseVector(r.embedding);
          if (typeof r.content_hash === "string" && vector)
            found.set(r.content_hash, vector);
        }
      }
      return found;
    },

    async listDocuments(scope: StoreScope): Promise<DocumentInfo[]> {
      const tenantId = requireTenant(scope);
      if ((await existingDimensions()) === undefined) return [];
      const { rows } = await query(
        `SELECT doc_id, count(*)::int AS chunks FROM ${t}
         WHERE tenant_id = $1 GROUP BY doc_id ORDER BY doc_id`,
        [tenantId],
      );
      return rows.map((r) => ({ docId: r.doc_id as string, chunks: Number(r.chunks) }));
    },

    async deleteDocument(docId: string, scope: StoreScope): Promise<void> {
      const tenantId = requireTenant(scope);
      if ((await existingDimensions()) === undefined) return;
      await query(`DELETE FROM ${t} WHERE tenant_id = $1 AND doc_id = $2`, [
        tenantId,
        docId,
      ]);
    },

    close: internals.close,
  };
}

/** A next step for the connection errors people hit most often. */
export function pgConnectHint(err: unknown, host = ""): string {
  const message = String((err as Error)?.message ?? err);
  if (/tenant\/user .* not found|tenant or user not found/i.test(message)) {
    return " (the Supabase pooler does not know this project: copy the exact Session pooler host from Supabase > Connect, including its region and aws-0 or aws-1 prefix)";
  }
  if (
    /^db\..+\.supabase\.co$/i.test(host) &&
    /ENOTFOUND|ENETUNREACH|EHOSTUNREACH|getaddrinfo|timeout/i.test(message)
  ) {
    return " (this is Supabase's direct connection, which needs IPv6: use the Session pooler connection string from Supabase > Connect)";
  }
  if (/ENOTFOUND|getaddrinfo/i.test(message)) {
    return " (the database host was not found: copy the full connection string again)";
  }
  if (/password authentication failed/i.test(message)) {
    return " (check the user and password; special characters in the password must be URL-encoded)";
  }
  if (/self[- ]signed certificate|unable to verify|certificate/i.test(message)) {
    return " (TLS certificate rejected: pass ssl: { rejectUnauthorized: false }, or your host's CA certificate)";
  }
  if (/ETIMEDOUT|ECONNREFUSED|ENETUNREACH|timeout/i.test(message)) {
    return " (the database did not answer: check the host and port, and on Supabase use the Session pooler connection string)";
  }
  return "";
}

/** The host of a connection string, for hints. Empty if it cannot be parsed. */
function hostOf(connectionString: string | undefined): string {
  try {
    return new URL(connectionString ?? "").hostname;
  } catch {
    return "";
  }
}

interface PgModule {
  Pool: new (config: Record<string, unknown>) => PgQueryable & { end(): Promise<void> };
}

async function loadPg(): Promise<PgModule> {
  try {
    const mod = (await import("pg")) as unknown as PgModule & { default?: PgModule };
    return mod.Pool ? mod : (mod.default as PgModule);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") {
      throw new Error("The Postgres store needs the pg package: run `npm install pg`.", {
        cause: err,
      });
    }
    throw err;
  }
}

/**
 * A vector store backed by PostgreSQL with pgvector: Supabase, Neon, AWS RDS,
 * or your own server. It creates the table and indexes for you on first use.
 *
 * @example
 * const store = postgresStore({ connectionString: process.env.DATABASE_URL });
 */
export function postgresStore(opts: PostgresStoreOptions = {}): PostgresVectorStore {
  if (!opts.pool && !opts.connectionString) {
    throw new Error(
      "postgresStore needs a connectionString (e.g. process.env.DATABASE_URL) or a pool.",
    );
  }
  let owned: (PgQueryable & { end(): Promise<void> }) | undefined;
  let checked: Promise<PgQueryable> | undefined;

  async function connect(): Promise<PgQueryable> {
    const pg = await loadPg();
    owned = new pg.Pool({
      connectionString: opts.connectionString,
      ...(opts.ssl === undefined ? {} : { ssl: opts.ssl }),
    });
    try {
      await owned.query("SELECT 1");
    } catch (err) {
      await owned.end().catch(() => {});
      owned = undefined;
      // Driver errors do not include the password, but keep the URL out entirely.
      throw new Error(
        redactSecrets(
          `Could not connect to Postgres: ${(err as Error).message}${pgConnectHint(err, hostOf(opts.connectionString))}`,
        ),
        { cause: err },
      );
    }
    return owned;
  }

  return createPostgresStore(
    {
      async getPool() {
        if (opts.pool) return opts.pool;
        checked ??= connect().catch((err: unknown) => {
          checked = undefined;
          throw err;
        });
        return checked;
      },
      async close() {
        if (owned) await owned.end();
        owned = undefined;
        checked = undefined;
      },
    },
    opts,
  );
}
