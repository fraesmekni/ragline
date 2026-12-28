import type { Chunk, SearchOptions, SearchResult, VectorStore } from "../types";

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * An in-memory vector store. Zero setup, perfect for demos, tests and small
 * datasets. Not persistent. Swap for the MongoDB store in production.
 */
export function memoryStore(): VectorStore {
  const data: Chunk[] = [];

  return {
    async add(chunks: Chunk[]): Promise<void> {
      data.push(...chunks);
    },

    async search(
      embedding: number[],
      topK: number,
      opts: SearchOptions = {},
    ): Promise<SearchResult[]> {
      const pool =
        opts.tenantId !== undefined
          ? data.filter((c) => c.tenantId === opts.tenantId)
          : data;

      return pool
        .flatMap((c) =>
          c.embedding ? [{ ...c, score: cosineSimilarity(embedding, c.embedding) }] : [],
        )
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
    },
  };
}
