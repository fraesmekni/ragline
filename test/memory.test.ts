import { describe, expect, it } from "vitest";
import { memoryStore } from "../src/memory";
import type { Chunk, StoreScope } from "../src/types";

function chunk(id: string, embedding: number[], tenantId = "t1", docId = "d"): Chunk {
  return { id, docId, text: id, embedding, tenantId };
}

const t1 = { tenantId: "t1" };

describe("memoryStore", () => {
  it("ranks by cosine similarity", async () => {
    const store = memoryStore();
    await store.add([chunk("x", [1, 0]), chunk("y", [0, 1]), chunk("xy", [1, 1])]);
    const results = await store.search([1, 0], 3, t1);
    expect(results.map((r) => r.id)).toEqual(["x", "xy", "y"]);
    expect(results[0].score).toBeCloseTo(1);
  });

  it("upserts chunks with the same id", async () => {
    const store = memoryStore();
    await store.add([chunk("a", [1, 0])]);
    await store.add([{ ...chunk("a", [1, 0]), text: "updated" }]);
    const results = await store.search([1, 0], 10, t1);
    expect(results.map((r) => r.text)).toEqual(["updated"]);
  });

  it("deletes a document only within its tenant", async () => {
    const store = memoryStore();
    await store.add([chunk("a", [1, 0], "t1", "doc"), chunk("b", [1, 0], "t2", "doc")]);
    await store.deleteDocument("doc", t1);
    expect(await store.search([1, 0], 10, t1)).toEqual([]);
    expect(await store.search([1, 0], 10, { tenantId: "t2" })).toHaveLength(1);
  });

  it("refuses unscoped calls", async () => {
    const store = memoryStore();
    const noScope = undefined as unknown as StoreScope;
    await expect(store.search([1], 1, noScope)).rejects.toThrow(/tenantId/);
    await expect(store.deleteDocument("d", { tenantId: "" })).rejects.toThrow(/tenantId/);
    await expect(store.add([{ ...chunk("a", [1]), tenantId: "" }])).rejects.toThrow(
      /tenantId/,
    );
  });

  it("rejects chunks without embeddings", async () => {
    const store = memoryStore();
    await expect(
      store.add([{ id: "a", docId: "d", text: "a", tenantId: "t1" }]),
    ).rejects.toThrow(/no embedding/);
  });

  it("detects a change of embedding model", async () => {
    const store = memoryStore();
    await store.add([chunk("a", [1, 0, 0])]);
    await expect(store.add([chunk("b", [1, 0])])).rejects.toThrow(/size mismatch/);
    await expect(store.search([1, 0], 1, t1)).rejects.toThrow(/size mismatch/);
  });

  it("returns a zero score for zero vectors instead of NaN", async () => {
    const store = memoryStore();
    await store.add([chunk("z", [0, 0])]);
    expect((await store.search([1, 0], 1, t1))[0].score).toBe(0);
  });

  it("does not let callers mutate stored chunks", async () => {
    const store = memoryStore();
    const c = { ...chunk("a", [1, 0]), metadata: { k: 1 } };
    await store.add([c]);
    c.metadata.k = 2;
    expect((await store.search([1, 0], 1, t1))[0].metadata).toEqual({ k: 1 });
  });
});
