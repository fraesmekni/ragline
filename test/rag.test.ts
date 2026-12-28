import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRAG, DEFAULT_TENANT } from "../src/index";
import { memoryStore } from "../src/memory";
import type { ChatMessage, Embedder, LLM } from "../src/types";
import { makePdf } from "./helpers/pdf";

/** A deterministic fake embedder: no network, encodes a few keyword features. */
const fakeEmbedder: Embedder = {
  async embed(texts) {
    return texts.map((t) => {
      const lower = t.toLowerCase();
      return [
        lower.includes("cat") ? 1 : 0,
        lower.includes("dog") ? 1 : 0,
        lower.includes("fish") ? 1 : 0,
      ];
    });
  },
};

/** A fake LLM that records what it was sent. */
function recordingLLM() {
  const calls: ChatMessage[][] = [];
  const llm: LLM = {
    async generate(messages) {
      calls.push(messages);
      return messages[1]?.content.toLowerCase().includes("cat")
        ? "Cats are independent pets. [1]"
        : "I don't know.";
    },
    async *stream(messages) {
      calls.push(messages);
      yield "Cats ";
      yield "are ";
      yield "great.";
    },
  };
  return { llm, calls };
}

const sentenceChunker = {
  chunk: (t: string) =>
    t
      .split(". ")
      .map((s) => s.trim())
      .filter(Boolean),
};

describe("createRAG: ingest", () => {
  it("ingests raw text and reports counts", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    const result = await rag.ingest({
      text: "Cats are independent. Dogs are loyal. Fish are quiet.",
    });
    expect(result).toEqual({
      documents: 1,
      chunks: 1,
      embedded: 1,
      reused: 0,
      skipped: [],
    });
  });

  it("rejects a path that does not exist instead of storing it as text", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    await expect(rag.ingest("./no-such-folder")).rejects.toThrow(/Path not found/);
  });

  it("ingests many records at once, embedding them in batches", async () => {
    const batches: number[] = [];
    const counting: Embedder = {
      async embed(texts) {
        batches.push(texts.length);
        return fakeEmbedder.embed(texts);
      },
    };
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: counting, store: memoryStore(), llm });
    const records = Array.from({ length: 5 }, (_, i) => ({
      docId: `pet:${i}`,
      text: i === 3 ? "A cat named Tom." : `Dog number ${i}.`,
      metadata: { n: i },
    }));
    expect(await rag.ingest(records)).toMatchObject({ documents: 5, chunks: 5 });
    expect(batches).toEqual([5]);
    const { sources } = await rag.query("cat");
    expect(sources[0]).toMatchObject({ docId: "pet:3", metadata: { n: 3 } });
  });

  it("rejects duplicate docIds and bad items in an array", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    await expect(
      rag.ingest([
        { text: "a", docId: "x" },
        { text: "b", docId: "x" },
      ]),
    ).rejects.toThrow(/Duplicate docId "x"/);
    // @ts-expect-error testing a bad runtime value
    await expect(rag.ingest([{ text: "a" }, { nope: 1 }])).rejects.toThrow(
      /array of them/,
    );
  });

  it("rejects input that is neither a path nor { text }", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    // @ts-expect-error testing a bad runtime value
    await expect(rag.ingest({ docId: "x" })).rejects.toThrow(/expects a path/);
  });

  it("replaces a document on re-ingest instead of duplicating it", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({
      embedder: fakeEmbedder,
      store: memoryStore(),
      llm,
      chunker: sentenceChunker,
    });
    await rag.ingest({ text: "Cats purr. Cats nap. Cats hunt.", docId: "cats" });
    await rag.ingest({ text: "Cats purr.", docId: "cats" });
    const answer = await rag.query("cats", { topK: 10 });
    expect(answer.sources.map((s) => s.text)).toEqual(["Cats purr."]);
  });

  it("gives the same raw text the same id, so re-ingesting it is idempotent", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    await rag.ingest({ text: "Cats are independent." });
    await rag.ingest({ text: "Cats are independent." });
    const answer = await rag.query("cats", { topK: 10 });
    expect(answer.sources).toHaveLength(1);
    expect(answer.sources[0].docId).toMatch(/^text-[0-9a-f]{16}$/);
  });

  it("keeps user metadata and adds the chunk index", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    await rag.ingest({ text: "Cats.", docId: "c", metadata: { url: "https://x" } });
    const { sources } = await rag.query("cats");
    expect(sources[0].metadata).toEqual({ url: "https://x", chunkIndex: 0 });
  });

  it("leaves stored data untouched when embedding fails", async () => {
    const { llm } = recordingLLM();
    const store = memoryStore();
    const good = createRAG({ embedder: fakeEmbedder, store, llm });
    await good.ingest({ text: "Cats purr.", docId: "cats" });

    const failing = createRAG({
      embedder: {
        embed: async () => {
          throw new Error("network down");
        },
      },
      store,
      llm,
    });
    await expect(failing.ingest({ text: "new", docId: "cats" })).rejects.toThrow(
      "network down",
    );
    expect((await good.query("cats")).sources[0].text).toBe("Cats purr.");
  });

  it("fails clearly when the embedder returns the wrong number of vectors", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({
      embedder: { embed: async () => [] },
      store: memoryStore(),
      llm,
    });
    await expect(rag.ingest({ text: "Cats." })).rejects.toThrow(/0 vectors for 1 texts/);
  });

  it("batches embedding requests", async () => {
    const batches: number[] = [];
    const counting: Embedder = {
      async embed(texts) {
        batches.push(texts.length);
        return fakeEmbedder.embed(texts);
      },
    };
    const { llm } = recordingLLM();
    const rag = createRAG({
      embedder: counting,
      store: memoryStore(),
      llm,
      chunker: sentenceChunker,
      embedBatchSize: 2,
    });
    await rag.ingest({ text: "a cat. a dog. a fish. a cat dog. a fish cat." });
    expect(batches).toEqual([2, 2, 1]);
  });
});

describe("createRAG: folders", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ragline-rag-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("ingests a folder including subfolders, without id collisions", async () => {
    await mkdir(join(dir, "a"));
    await mkdir(join(dir, "b"));
    await writeFile(join(dir, "a", "notes.md"), "Cats sleep a lot.");
    await writeFile(join(dir, "b", "notes.md"), "Cats like boxes.");
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    expect(await rag.ingest(dir)).toEqual({
      documents: 2,
      chunks: 2,
      embedded: 2,
      reused: 0,
      skipped: [],
    });
    const { sources } = await rag.query("cats", { topK: 10 });
    expect(sources).toHaveLength(2);
  });
});

describe("createRAG: PDFs", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ragline-rag-pdf-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps the page number on every chunk and shows it to the LLM", async () => {
    await writeFile(
      join(dir, "handbook.pdf"),
      makePdf(["Dogs must be on a leash.", "Cats may roam freely."]),
    );
    const { llm, calls } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    const result = await rag.ingest(dir);
    expect(result).toEqual({
      documents: 1,
      chunks: 2,
      embedded: 2,
      reused: 0,
      skipped: [],
    });

    const { sources } = await rag.query("cats");
    expect(sources[0].text).toBe("Cats may roam freely.");
    expect(sources[0].metadata).toMatchObject({ page: 2, pages: 2, chunkIndex: 1 });
    expect(calls[0][1].content).toMatch(/document="[^"]*handbook\.pdf" page="2"/);
  });

  it("reports skipped files in the ingest result", async () => {
    await writeFile(join(dir, "scan.pdf"), makePdf([""]));
    await writeFile(join(dir, "notes.md"), "Cats nap.");
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    const result = await rag.ingest(dir);
    expect(result.documents).toBe(1);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].reason).toMatch(/scanned PDF/);
  });
});

describe("createRAG: query", () => {
  it("retrieves the most relevant chunk and grounds the answer", async () => {
    const { llm, calls } = recordingLLM();
    const rag = createRAG({
      embedder: fakeEmbedder,
      store: memoryStore(),
      llm,
      chunker: sentenceChunker,
    });
    await rag.ingest({ text: "Cats are independent. Dogs are loyal. Fish are quiet." });
    const answer = await rag.query("tell me about cats");
    expect(answer.sources[0].text.toLowerCase()).toContain("cat");
    expect(answer.text).toContain("[1]");
    // Retrieved text must not be in the system prompt.
    expect(calls[0][0].role).toBe("system");
    expect(calls[0][0].content).not.toContain("Cats are independent");
    expect(calls[0][1].content).toContain("Cats are independent");
  });

  it("respects topK from config and per call", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({
      embedder: fakeEmbedder,
      store: memoryStore(),
      llm,
      chunker: sentenceChunker,
      topK: 1,
    });
    await rag.ingest({ text: "a cat. a dog. a fish" });
    expect((await rag.query("cat")).sources).toHaveLength(1);
    expect((await rag.query("cat", { topK: 3 })).sources).toHaveLength(3);
  });

  it("rejects an empty question and a bad topK", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    await expect(rag.query("   ")).rejects.toThrow(/non-empty/);
    await expect(rag.query("cats", { topK: 0 })).rejects.toThrow(/positive integer/);
  });

  it("streams tokens and returns sources for citations", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    await rag.ingest({ text: "Cats are independent." });
    const { textStream, sources } = await rag.query("cats", { stream: true });
    expect(sources[0].text).toBe("Cats are independent.");
    let out = "";
    for await (const token of textStream) out += token;
    expect(out).toBe("Cats are great.");
  });
});

describe("createRAG: tenants", () => {
  it("isolates tenants sharing one store", async () => {
    const store = memoryStore();
    const { llm } = recordingLLM();
    const acme = createRAG({ embedder: fakeEmbedder, store, llm, tenantId: "acme" });
    const other = createRAG({ embedder: fakeEmbedder, store, llm, tenantId: "other" });
    await acme.ingest({ text: "Cats are independent." });
    expect((await other.query("cats")).sources).toHaveLength(0);
    expect((await acme.query("cats")).sources).toHaveLength(1);
  });

  it("does not let an unscoped pipeline read a named tenant's data", async () => {
    const store = memoryStore();
    const { llm } = recordingLLM();
    const acme = createRAG({ embedder: fakeEmbedder, store, llm, tenantId: "acme" });
    const unscoped = createRAG({ embedder: fakeEmbedder, store, llm });
    await acme.ingest({ text: "Cats are secret." });
    expect((await unscoped.query("cats")).sources).toHaveLength(0);
  });

  it("stores chunks under the default tenant when none is given", async () => {
    const { llm } = recordingLLM();
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm });
    await rag.ingest({ text: "Cats." });
    expect((await rag.query("cats")).sources[0].tenantId).toBe(DEFAULT_TENANT);
  });

  it("rejects invalid config", () => {
    const { llm } = recordingLLM();
    const base = { embedder: fakeEmbedder, store: memoryStore(), llm };
    expect(() => createRAG({ ...base, tenantId: " " })).toThrow(/tenantId/);
    expect(() => createRAG({ ...base, topK: 1.5 })).toThrow(/topK/);
    expect(() => createRAG({ ...base, embedBatchSize: 0 })).toThrow(/embedBatchSize/);
  });
});
