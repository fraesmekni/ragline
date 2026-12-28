/**
 * Core types for Ragline. Every stage of the pipeline is an interface with a
 * default implementation, so any part can be swapped without touching the rest.
 */

/** A raw document, before chunking. */
export interface LoadedDoc {
  docId: string;
  text: string;
  metadata?: Record<string, unknown>;
}

/** A single chunk of a document, optionally with its embedding. */
export interface Chunk {
  id: string;
  docId: string;
  text: string;
  embedding?: number[];
  metadata?: Record<string, unknown>;
  /** Tenant isolation key. Present from v0.1 even in single-user mode. */
  tenantId?: string;
}

/** A chunk returned from a search, with its similarity score. */
export interface SearchResult extends Chunk {
  score: number;
}

/** Loads documents from a source (a file path, a directory, or raw text). */
export interface Loader {
  load(source: string): Promise<LoadedDoc[]>;
}

/** Splits document text into chunks. */
export interface Chunker {
  chunk(text: string): string[];
}

/** Turns text into embedding vectors. Must accept and return a batch. */
export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
}

/** Filters a search can apply at the store layer. */
export interface SearchOptions {
  tenantId?: string;
}

/** Stores chunks and retrieves the most similar ones for a query vector. */
export interface VectorStore {
  add(chunks: Chunk[]): Promise<void>;
  search(
    embedding: number[],
    topK: number,
    opts?: SearchOptions,
  ): Promise<SearchResult[]>;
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
  text: string;
  sources: SearchResult[];
}
