import type { SearchResult } from "./types";

/** The usual constant for Reciprocal Rank Fusion: dampens the weight of rank 1. */
export const RRF_K = 60;

/**
 * Merges vector and keyword results with Reciprocal Rank Fusion: each result
 * scores `1 / (60 + rank)` in every list it appears in, so chunks found by both
 * searches rise to the top. Keyword results are marked `keywordMatch: true`.
 * Every result keeps its 0 to 1 vector `score`.
 */
export function fuseResults(
  vector: SearchResult[],
  keyword: SearchResult[],
  topK: number,
): SearchResult[] {
  const fused = new Map<string, { result: SearchResult; rank: number }>();
  const add = (list: SearchResult[], isKeyword: boolean) => {
    list.forEach((result, i) => {
      const entry = fused.get(result.id);
      const points = 1 / (RRF_K + i + 1);
      if (entry) {
        entry.rank += points;
        if (isKeyword) entry.result = { ...entry.result, keywordMatch: true };
      } else {
        fused.set(result.id, {
          result: isKeyword ? { ...result, keywordMatch: true } : result,
          rank: points,
        });
      }
    });
  };
  add(vector, false);
  add(keyword, true);
  return [...fused.values()]
    .sort((a, b) => b.rank - a.rank || b.result.score - a.result.score)
    .slice(0, topK)
    .map((e) => e.result);
}

/** Common English words that carry no meaning for a keyword search. */
const STOP_WORDS = new Set(
  (
    "a an and are as at be but by can could did do does for from had has have how i if " +
    "in into is it its me my of on or our so than that the their them then there these " +
    "they this to was we were what when where which who why will with would you your"
  ).split(" "),
);

/** One word with a plural "s" removed, so "tents" matches "tent". */
function normalize(w: string): string {
  return w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
}

/**
 * The meaningful words of a text, lowercased: letters and digits, so
 * "TNT-TRL3" gives "tnt" and "trl3", without common words such as "the".
 */
export function keywordWords(text: string): string[] {
  return (text.match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((w) => w.toLowerCase())
    .filter((w) => !STOP_WORDS.has(w));
}

/** The searchable terms of a text, for the in-memory store: words without a plural "s". */
export function keywordTerms(text: string): string[] {
  return keywordWords(text).map(normalize);
}
