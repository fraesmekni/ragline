import type { Chunk, SearchResult, StoreScope, VectorStore } from "../types";
import { requireTenant } from "./scope";

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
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
    ): Promise<SearchResult[]> {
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
        if (!chunk.embedding) continue;
        results.push({ ...chunk, score: cosineSimilarity(embedding, chunk.embedding) });
      }
      return results.sort((a, b) => b.score - a.score).slice(0, topK);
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

    async deleteDocument(docId: string, scope: StoreScope): Promise<void> {
      const byId = tenants.get(requireTenant(scope));
      if (!byId) return;
      for (const [id, chunk] of byId) {
        if (chunk.docId === docId) byId.delete(id);
      }
    },
  };
}
