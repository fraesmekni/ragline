/**
 * Core types for Ragline. Every stage of the pipeline is an interface with a
 * default implementation, so any part can be swapped without touching the rest.
 */

/** Part of a document with its own metadata, e.g. one page of a PDF. */
export interface DocSection {
  text: string;
  /** Merged into the metadata of every chunk cut from this section, e.g. `{ page: 4 }`. */
  metadata?: Record<string, unknown>;
}

/** A raw document, before chunking. */
export interface LoadedDoc {
  /** Stable identifier, e.g. the file path relative to the working directory. */
  docId: string;
  /** The full text. Ignored for chunking when `sections` is set. */
  text: string;
  /** Stored with every chunk of the document. */
  metadata?: Record<string, unknown>;
  /**
   * Optional parts that are chunked separately, so each chunk knows where it
   * came from. A chunk never spans two sections.
   */
  sections?: DocSection[];
}

/** A file the loader found but could not use, and why. */
export interface SkippedFile {
  /** The file's id, e.g. "docs/scan.pdf". */
  docId: string;
  /** Why it was skipped, e.g. "no extractable text (scanned PDF?)". */
  reason: string;
}

/** What a loader returns. */
export interface LoadResult {
  docs: LoadedDoc[];
  /** Files found but not loaded. Reported in `ingest()`'s result. */
  skipped: SkippedFile[];
}

/** A single chunk of a document, optionally with its embedding. */
export interface Chunk {
  /** Unique within a tenant: `${docId}#${index}`. */
  id: string;
  docId: string;
  text: string;
  embedding?: number[];
  metadata?: Record<string, unknown>;
  /** Tenant isolation key. Always set; single-tenant apps use `"default"`. */
  tenantId: string;
  /**
   * Hash of the embedder id and the text. Lets a re-ingest reuse the stored
   * embedding of an unchanged chunk instead of paying for a new one.
   */
  contentHash?: string;
}

/** A chunk returned from a search, with its similarity score. */
export interface SearchResult extends Chunk {
  /**
   * Similarity to the query, from 0 to 1. Higher is more relevant. Both
   * built-in stores use the same scale, so one `minScore` works for either.
   */
  score: number;
  /**
   * Set by a hybrid query when the keyword search found this chunk: it
   * contains every word of the question. Such chunks are kept even below
   * `minScore`, because they match exactly.
   */
  keywordMatch?: boolean;
  /**
   * Set when a reranker scored this chunk: how well it answers the question,
   * on the reranker's scale (0 to 1 for the built-in ones). Sources are then
   * sorted by it.
   */
  rerankScore?: number;
}

/** A value a metadata filter can match. */
export type FilterValue = string | number | boolean;

/**
 * Restricts a search to chunks whose metadata matches every field. A list
 * means "any of these values".
 * @example { category: "tents", inStock: true }
 * @example { category: ["tents", "sleeping-bags"] }
 */
export type MetadataFilter = Record<string, FilterValue | FilterValue[]>;

/** Extra options for `VectorStore.search`. */
export interface SearchOptions {
  /** Only return chunks whose metadata matches. Stores must apply it. */
  filter?: MetadataFilter;
}

/** One stored document, as listed by `listDocuments()`. */
export interface DocumentInfo {
  docId: string;
  /** Number of chunks stored for it. */
  chunks: number;
}

/** Loads documents from a file or folder path. */
export interface Loader {
  load(path: string): Promise<LoadResult>;
  /**
   * Parses one file already in memory, e.g. an upload. `filename` picks the
   * parser by its extension. Optional: without it, `ingest({ bytes })` throws.
   */
  loadBytes?(bytes: Uint8Array, filename: string, docId: string): Promise<LoadedDoc>;
}

/** Splits document text into chunks. */
export interface Chunker {
  chunk(text: string): string[];
}

/** Tokens one model call used, as reported by the provider. */
export interface Usage {
  /** Tokens read: the texts embedded, or the prompt. */
  inputTokens: number;
  /** Tokens written, for chat models. */
  outputTokens?: number;
}

/**
 * Optional extras Ragline passes to a model call. Implementing them is
 * optional: a custom model can ignore this argument.
 */
export interface CallOptions {
  /**
   * Call it once the provider has reported how many tokens the call used.
   * Without it, Ragline estimates the tokens for its traces.
   */
  onUsage?(usage: Usage): void;
}

/** Turns text into embedding vectors. Must accept and return a batch. */
export interface Embedder {
  /**
   * Identifies the model, e.g. "openai:text-embedding-3-small". When set,
   * embeddings are cached in the store and reused for unchanged text. Change
   * it whenever the vectors would change.
   */
  readonly id?: string;
  embed(texts: string[], options?: CallOptions): Promise<number[][]>;
}

/**
 * The tenant every store operation is scoped to. It is required, not optional,
 * so a store call can never accidentally read or write across tenants.
 */
export interface StoreScope {
  tenantId: string;
}

/** Stores chunks and retrieves the most similar ones for a query vector. */
export interface VectorStore {
  /** Inserts chunks, replacing any existing chunk with the same tenant and id. */
  add(chunks: Chunk[]): Promise<void>;
  /**
   * Returns the `topK` chunks most similar to `embedding`, within one tenant
   * only, applying `options.filter` when given.
   */
  search(
    embedding: number[],
    topK: number,
    scope: StoreScope,
    options?: SearchOptions,
  ): Promise<SearchResult[]>;
  /** Removes every chunk of one document, within one tenant only. */
  deleteDocument(docId: string, scope: StoreScope): Promise<void>;
  /** Optional: lists the stored documents of one tenant, sorted by `docId`. */
  listDocuments?(scope: StoreScope): Promise<DocumentInfo[]>;
  /**
   * Optional embedding cache: returns the stored embeddings for the given
   * content hashes, within one tenant only. Hashes not found are left out.
   */
  findEmbeddings?(hashes: string[], scope: StoreScope): Promise<Map<string, number[]>>;
  /**
   * Optional, for hybrid search: returns up to `topK` chunks of one tenant
   * that contain every word of `text` (full-text search, best match first),
   * applying `options.filter`. Each result's `score` is its similarity to
   * `embedding`, on the same 0 to 1 scale as `search`.
   */
  keywordSearch?(
    text: string,
    embedding: number[],
    topK: number,
    scope: StoreScope,
    options?: SearchOptions,
  ): Promise<SearchResult[]>;
}

/**
 * Re-scores retrieved chunks by reading the question and each passage
 * together, which is more accurate than comparing embeddings. Used by
 * `RAGConfig.reranker`.
 */
export interface Reranker {
  /** Identifies the model, e.g. "cohere:rerank-v4.0-pro". */
  readonly id?: string;
  /**
   * Returns one score per passage, in the same order: higher means the
   * passage answers the query better.
   */
  rerank(query: string, passages: string[], options?: CallOptions): Promise<number[]>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** A previous turn of the conversation, passed to `query()` as `history`. */
export interface HistoryMessage {
  role: "user" | "assistant";
  content: string;
}

/** A chat LLM that can answer in full or stream tokens. */
export interface LLM {
  generate(messages: ChatMessage[], options?: CallOptions): Promise<string>;
  stream(messages: ChatMessage[], options?: CallOptions): AsyncIterable<string>;
}

/** The result of a query: the answer plus the chunks it was grounded in. */
export interface QueryAnswer {
  /** The generated answer. */
  text: string;
  /** The chunks used to answer, most relevant first. `[1]` in the text is `sources[0]`. */
  sources: SearchResult[];
}

/** The result of a streaming query. Sources are available before the first token. */
export interface StreamingAnswer {
  /** The answer, token by token. Can be iterated once. */
  textStream: AsyncIterable<string>;
  /** The chunks used to answer, most relevant first. `[1]` in the text is `sources[0]`. */
  sources: SearchResult[];
}
