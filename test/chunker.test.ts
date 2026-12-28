import { describe, expect, it } from "vitest";
import { createChunker } from "../src/chunker";

describe("createChunker", () => {
  it("returns no chunks for empty or blank text", () => {
    const chunker = createChunker();
    expect(chunker.chunk("")).toEqual([]);
    expect(chunker.chunk("  \n\n \t ")).toEqual([]);
  });

  it("keeps short text as one chunk, with its line breaks", () => {
    const text = "# Title\n\nFirst paragraph.\n\n- item one\n- item two";
    expect(createChunker().chunk(text)).toEqual([text]);
  });

  it("normalizes Windows line endings and runs of blank lines", () => {
    expect(createChunker().chunk("a\r\n\r\n\r\n\r\nb  \r\nc")).toEqual(["a\n\nb\nc"]);
  });

  it("never exceeds the size limit", () => {
    const text = Array.from({ length: 200 }, (_, i) => `Sentence number ${i}.`).join(" ");
    const chunks = createChunker({ size: 100, overlap: 20 }).chunk(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(100);
  });

  it("prefers paragraph boundaries", () => {
    const p1 = "a".repeat(40);
    const p2 = "b".repeat(40);
    const chunks = createChunker({ size: 50, overlap: 0 }).chunk(`${p1}\n\n${p2}`);
    expect(chunks).toEqual([p1, p2]);
  });

  it("does not cut words in half", () => {
    const text = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu";
    const words = new Set(text.split(" "));
    for (const chunk of createChunker({ size: 20, overlap: 5 }).chunk(text)) {
      for (const word of chunk.split(" ")) expect(words.has(word)).toBe(true);
    }
  });

  it("overlaps consecutive chunks", () => {
    const text = "one two three four five six seven eight nine ten eleven twelve";
    const chunks = createChunker({ size: 25, overlap: 10 }).chunk(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (let i = 1; i < chunks.length; i++) {
      // Each chunk starts with words carried over from the end of the previous one.
      const firstWord = chunks[i].split(" ")[0];
      expect(chunks[i - 1].split(" ")).toContain(firstWord);
    }
  });

  it("hard-cuts a single word longer than the size", () => {
    const chunks = createChunker({ size: 10, overlap: 0 }).chunk("x".repeat(25));
    expect(chunks).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
  });

  it("covers all of the input text", () => {
    const text = Array.from({ length: 50 }, (_, i) => `word${i}`).join(" ");
    const joined = createChunker({ size: 40, overlap: 10 }).chunk(text).join(" ");
    for (let i = 0; i < 50; i++) expect(joined).toContain(`word${i}`);
  });

  it("rejects invalid options", () => {
    expect(() => createChunker({ size: 0 })).toThrow(/size/);
    expect(() => createChunker({ size: 100, overlap: 100 })).toThrow(/overlap/);
    expect(() => createChunker({ overlap: -1 })).toThrow(/overlap/);
  });
});
