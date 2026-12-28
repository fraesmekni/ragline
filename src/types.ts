/**
 * Core types for Ragline. Every stage of the pipeline is an interface with a
 * default implementation, so any part can be swapped without touching the rest.
 */

/** A raw document, before chunking. */
export interface LoadedDoc {
  /** Stable identifier, e.g. the file path relative to the ingested folder. */
  docId: string;
  text: string;
  metadata?: Record<string, unknown>;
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
}

/** A chunk returned from a search, with its similarity score. */
export interface SearchResult extends Chunk {
  /** Similarity to the query. Higher is more relevant. */
  score: number;
}

/** Loads documents from a file or folder path. */
export interface Loader {
  load(path: string): Promise<LoadedDoc[]>;
}

/** Splits document text into chunks. */
export interface Chunker {
  chunk(text: string): string[];
}

/** Turns text into embedding vectors. Must accept and return a batch. */
export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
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
  /** Returns the `topK` chunks most similar to `embedding`, within one tenant only. */
  search(embedding: number[], topK: number, scope: StoreScope): Promise<SearchResult[]>;
  /** Removes every chunk of one document, within one tenant only. */
  deleteDocument(docId: string, scope: StoreScope): Promise<void>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** A chat LLM that can answer in full or stream tokens. */
export interface LLM {
  generate(messages: ChatMessage[]): Promise<string>;
  stream(messages: ChatMessage[]): AsyncIterable<string>;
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
