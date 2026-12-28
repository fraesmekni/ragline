import type { Chunker } from "../types";

export interface ChunkerOptions {
  /**
   * Maximum chunk size in characters.
   * @default 1000
   */
  size?: number;
  /**
   * Characters of overlap carried from one chunk into the next, so an idea that
   * straddles a boundary is still found. Must be smaller than `size`.
   * @default 150
   */
  overlap?: number;
}

/** Split points, from the most meaningful (paragraphs) to the least (words). */
const SEPARATORS = ["\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " "];

/** Normalizes line endings and trims noise, but keeps paragraphs and lines. */
function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Splits on `sep`, keeping the separator at the end of each piece. */
function splitKeep(text: string, sep: string): string[] {
  const parts = text.split(sep);
  return parts.map((p, i) => (i < parts.length - 1 ? p + sep : p)).filter(Boolean);
}

/**
 * Breaks text into pieces no longer than `size`, using the most meaningful
 * separator that works. Only a single word longer than `size` is hard-cut.
 */
function splitIntoPieces(text: string, size: number, seps: string[]): string[] {
  if (text.length <= size) return [text];
  const sepIndex = seps.findIndex((s) => text.includes(s));
  if (sepIndex === -1) {
    const out: string[] = [];
    for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
    return out;
  }
  const rest = seps.slice(sepIndex + 1);
  return splitKeep(text, seps[sepIndex]).flatMap((piece) =>
    splitIntoPieces(piece, size, rest),
  );
}

/**
 * The default chunker: recursive and structure-aware, with no dependencies.
 * It prefers to break between paragraphs, then lines, then sentences, then
 * words, and merges small pieces up to `size` characters with `overlap`.
 */
export function createChunker(opts: ChunkerOptions = {}): Chunker {
  const size = opts.size ?? 1000;
  const overlap = opts.overlap ?? 150;
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(`Chunker size must be a positive integer, got ${size}.`);
  }
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= size) {
    throw new Error(`Chunker overlap must be an integer in [0, size), got ${overlap}.`);
  }

  return {
    chunk(text: string): string[] {
      const clean = normalize(text);
      if (!clean) return [];

      const pieces = splitIntoPieces(clean, size, SEPARATORS);
      const chunks: string[] = [];
      let window: string[] = [];
      let windowLen = 0;

      const emit = () => {
        const chunk = window.join("").trim();
        if (chunk) chunks.push(chunk);
      };

      for (const piece of pieces) {
        if (windowLen + piece.length > size && window.length > 0) {
          emit();
          // Keep a tail of the previous chunk as overlap, if the next piece fits.
          while (
            window.length > 0 &&
            (windowLen > overlap || windowLen + piece.length > size)
          ) {
            windowLen -= window[0].length;
            window = window.slice(1);
          }
        }
        window.push(piece);
        windowLen += piece.length;
      }
      emit();
      return chunks;
    },
  };
}
