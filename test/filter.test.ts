import { describe, expect, it } from "vitest";
import { matchesFilter, validateFilter } from "../src/filter";
import { memoryStore } from "../src/memory";
import type { Chunk } from "../src/types";

describe("validateFilter", () => {
  it("accepts plain fields with scalar values or lists", () => {
    const f = { category: "tents", inStock: true, price: 10, sku: ["a", "b"] };
    expect(validateFilter(f)).toBe(f);
  });

  it.each([
    [null, /must be an object/],
    [["x"], /must be an object/],
    [{ $where: "1" }, /Invalid filter field "\$where"/],
    [{ "metadata.x": 1 }, /Invalid filter field/],
    [{ "": 1 }, /Invalid filter field/],
    [{ tags: [] }, /empty list/],
    [{ tags: Array.from({ length: 101 }, (_, i) => String(i)) }, /more than 100/],
    [{ nested: { $gt: 1 } }, /string, number or boolean/],
    [{ n: NaN }, /string, number or boolean/],
    [{ n: [1, null] }, /string, number or boolean/],
  ])("rejects %j", (filter, error) => {
    expect(() => validateFilter(filter)).toThrow(error);
  });
});

describe("matchesFilter", () => {
  const meta = { category: "tents", inStock: true, tags: ["winter", "4-season"] };

  it("matches when every field matches", () => {
    expect(matchesFilter(meta, { category: "tents", inStock: true })).toBe(true);
    expect(matchesFilter(meta, { category: "tents", inStock: false })).toBe(false);
  });

  it("treats a list as any of its values", () => {
    expect(matchesFilter(meta, { category: ["boots", "tents"] })).toBe(true);
    expect(matchesFilter(meta, { category: ["boots", "jackets"] })).toBe(false);
  });

  it("matches a list in the metadata when any item matches", () => {
    expect(matchesFilter(meta, { tags: "winter" })).toBe(true);
    expect(matchesFilter(meta, { tags: ["summer", "4-season"] })).toBe(true);
    expect(matchesFilter(meta, { tags: "summer" })).toBe(false);
  });

  it("does not match missing fields, or inherited ones", () => {
    expect(matchesFilter(meta, { color: "red" })).toBe(false);
    expect(matchesFilter(undefined, { category: "tents" })).toBe(false);
    expect(matchesFilter({}, { toString: "x" })).toBe(false);
  });

  it("does not convert types", () => {
    expect(matchesFilter({ price: 10 }, { price: "10" })).toBe(false);
  });

  it("matches everything without a filter", () => {
    expect(matchesFilter(undefined, undefined)).toBe(true);
  });
});

describe("memoryStore: filters, scores and listing", () => {
  const t1 = { tenantId: "t1" };
  const chunk = (id: string, docId: string, metadata: Chunk["metadata"]): Chunk => ({
    id,
    docId,
    text: id,
    embedding: [1, 0],
    metadata,
    tenantId: "t1",
  });

  it("filters search results by metadata", async () => {
    const store = memoryStore();
    await store.add([
      chunk("a", "d1", { category: "tents" }),
      chunk("b", "d2", { category: "boots" }),
    ]);
    const results = await store.search([1, 0], 5, t1, { filter: { category: "boots" } });
    expect(results.map((r) => r.id)).toEqual(["b"]);
  });

  it("scores from 0 (opposite) to 1 (identical)", async () => {
    const store = memoryStore();
    await store.add([
      { ...chunk("same", "d", {}), embedding: [1, 0] },
      { ...chunk("orthogonal", "d", {}), embedding: [0, 1] },
      { ...chunk("opposite", "d", {}), embedding: [-1, 0] },
    ]);
    const scores = Object.fromEntries(
      (await store.search([1, 0], 3, t1)).map((r) => [r.id, r.score]),
    );
    expect(scores.same).toBeCloseTo(1);
    expect(scores.orthogonal).toBeCloseTo(0.5);
    expect(scores.opposite).toBeCloseTo(0);
  });

  it("lists documents with chunk counts, sorted, within one tenant", async () => {
    const store = memoryStore();
    await store.add([
      chunk("b#0", "b", {}),
      chunk("a#0", "a", {}),
      chunk("a#1", "a", {}),
      { ...chunk("c#0", "c", {}), tenantId: "t2" },
    ]);
    expect(await store.listDocuments?.(t1)).toEqual([
      { docId: "a", chunks: 2 },
      { docId: "b", chunks: 1 },
    ]);
    expect(await store.listDocuments?.({ tenantId: "nobody" })).toEqual([]);
  });
});
