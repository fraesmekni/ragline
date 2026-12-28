import type { Chunker } from "../types";

export interface ChunkerOptions {
  /** Target chunk size in characters. Default 1000. */
  size?: number;
  /** Characters of overlap between consecutive chunks. Default 150. */
  overlap?: number;
}

/**
 * A simple, dependency-free character chunker with overlap. Good enough for
 * v0.1; a token-aware or semantic chunker can be dropped in later.
 */
export function createChunker(opts: ChunkerOptions = {}): Chunker {
  const size = opts.size ?? 1000;
  const overlap = Math.min(opts.overlap ?? 150, size - 1);

  return {
    chunk(text: string): string[] {
      const clean = text.replace(/\s+/g, " ").trim();
      if (!clean) return [];

      const chunks: string[] = [];
      let start = 0;
      while (start < clean.length) {
        const end = Math.min(start + size, clean.length);
        chunks.push(clean.slice(start, end));
        if (end === clean.length) break;
        start = end - overlap;
      }
      return chunks;
    },
  };
}
