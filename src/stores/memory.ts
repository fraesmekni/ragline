import { matchesFilter } from "../filter";
import { keywordTerms } from "../hybrid";
import type {
  Chunk,
  DocumentInfo,
  SearchOptions,
  SearchResult,
  StoreScope,
  VectorStore,
} from "../types";
import { requireTenant } from "./scope";

/** Cosine similarity from -1 to 1, or undefined when a vector is all zeros. */
function cosineSimilarity(a: number[], b: number[]): number | undefined {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return undefined;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Maps cosine similarity (-1 to 1) to 0 to 1, the scale Atlas Vector Search uses. */
function toScore(similarity: number): number {
  return (1 + similarity) / 2;
}

/**
 * An in-memory vector store. Zero setup, perfect for demos, tests and small
 * datasets. Not persistent, and not shared between processes: use the MongoDB
 * store in production.
 */
export function memoryStore(): VectorStore {
  // tenantId -> chunk id -> chunk. Tenants live in separate maps, so a lookup
  // in one tenant cannot return another tenant's data.
  const tenants = new Map<string, Map<string, Chunk>>();
  let dimensions: number | undefined;

  /** The chunks of one tenant that pass `keep` and the filter, scored against `embedding`. */
  function scored(
    embedding: number[],
    scope: StoreScope,
    options: SearchOptions,
    keep: (chunk: Chunk) => boolean,
  ): SearchResult[] {
    const byId = tenants.get(requireTenant(scope));
    if (!byId) return [];
    if (dimensions !== undefined && embedding.length !== dimensions) {
      throw new Error(
        `Embedding size mismatch: the store holds ${dimensions}-dimension vectors, ` +
          `the query has ${embedding.length}. Use the same embedding model for both.`,
      );
    }
    const results: SearchResult[] = [];
    for (const chunk of byId.values()) {
      if (!chunk.embedding || !matchesFilter(chunk.metadata, options.filter)) continue;
      if (!keep(chunk)) continue;
      const similarity = cosineSimilarity(embedding, chunk.embedding);
      // A zero vector has no direction, so it is not similar to anything.
      results.push({
        ...chunk,
        score: similarity === undefined ? 0 : toScore(similarity),
      });
    }
    return results;
  }

  return {
    async add(chunks: Chunk[]): Promise<void> {
      for (const chunk of chunks) {
        const tenantId = requireTenant(chunk);
        if (!chunk.embedding) {
          throw new Error(`Chunk "${chunk.id}" has no embedding.`);
        }
        dimensions ??= chunk.embedding.length;
        if (chunk.embedding.length !== dimensions) {
          throw new Error(
            `Embedding size mismatch: the store holds ${dimensions}-dimension vectors, ` +
              `got ${chunk.embedding.length}. Did the embedding model change?`,
          );
        }
        let byId = tenants.get(tenantId);
        if (!byId) tenants.set(tenantId, (byId = new Map()));
        byId.set(chunk.id, { ...chunk, metadata: { ...chunk.metadata } });
      }
    },

    async search(
      embedding: number[],
      topK: number,
      scope: StoreScope,
      options: SearchOptions = {},
    ): Promise<SearchResult[]> {
      return scored(embedding, scope, options, () => true)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
    },

    async keywordSearch(
      text: string,
      embedding: number[],
      topK: number,
      scope: StoreScope,
      options: SearchOptions = {},
    ): Promise<SearchResult[]> {
      const wanted = [...new Set(keywordTerms(text))];
      if (wanted.length === 0) return [];
      // Every word of the question must appear; more occurrences rank higher.
      const hits = new Map<string, number>();
      const results = scored(embedding, scope, options, (chunk) => {
        const counts = new Map<string, number>();
        for (const term of keywordTerms(chunk.text)) {
          counts.set(term, (counts.get(term) ?? 0) + 1);
        }
        if (!wanted.every((w) => counts.has(w))) return false;
        hits.set(
          chunk.id,
          wanted.reduce((sum, w) => sum + (counts.get(w) ?? 0), 0),
        );
        return true;
      });
      return results
        .sort(
          (a, b) => (hits.get(b.id) ?? 0) - (hits.get(a.id) ?? 0) || b.score - a.score,
        )
        .slice(0, topK);
    },

    async findEmbeddings(
      hashes: string[],
      scope: StoreScope,
    ): Promise<Map<string, number[]>> {
      const found = new Map<string, number[]>();
      const byId = tenants.get(requireTenant(scope));
      if (!byId) return found;
      const wanted = new Set(hashes);
      for (const chunk of byId.values()) {
        if (chunk.contentHash && chunk.embedding && wanted.has(chunk.contentHash)) {
          found.set(chunk.contentHash, chunk.embedding);
        }
      }
      return found;
    },

    async listDocuments(scope: StoreScope): Promise<DocumentInfo[]> {
      const counts = new Map<string, number>();
      for (const chunk of tenants.get(requireTenant(scope))?.values() ?? []) {
        counts.set(chunk.docId, (counts.get(chunk.docId) ?? 0) + 1);
      }
      return [...counts]
        .map(([docId, chunks]) => ({ docId, chunks }))
        .sort((a, b) => (a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : 0));
    },

    async deleteDocument(docId: string, scope: StoreScope): Promise<void> {
      const byId = tenants.get(requireTenant(scope));
      if (!byId) return;
      for (const [id, chunk] of byId) {
        if (chunk.docId === docId) byId.delete(id);
      }
    },
  };
}
