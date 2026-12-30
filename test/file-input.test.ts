import { describe, expect, it } from "vitest";
import { createRAG, RaglineError } from "../src/index";
import { createFileLoader } from "../src/loaders/files";
import { memoryStore } from "../src/stores/memory";
import type { Embedder, LLM } from "../src/types";
import { makePdf } from "./helpers/pdf";

const embedder: Embedder = {
  id: "fake:bytes",
  embed: async (texts) => texts.map((t) => [t.length % 7, 1]),
};
const llm: LLM = {
  generate: async () => "ok",
  async *stream() {
    yield "ok";
  },
};
const bytes = (text: string) => new TextEncoder().encode(text);

describe("ingest({ bytes, filename })", () => {
  it("parses a file in memory by its extension, with the filename as docId", async () => {
    const store = memoryStore();
    const rag = createRAG({ embedder, llm, store });
    const result = await rag.ingest({
      bytes: bytes("---\ntitle: FAQ\n---\nRefunds take 5 days."),
      filename: "faq.md",
      metadata: { uploadedBy: "ana" },
    });
    expect(result).toMatchObject({ documents: 1, chunks: 1, skipped: [] });
    expect(await rag.listDocuments()).toEqual([{ docId: "faq.md", chunks: 1 }]);
    const [hit] = await store.search([3, 1], 1, { tenantId: "default" });
    expect(hit.text).toContain("Refunds take 5 days.");
    expect(hit.metadata).toMatchObject({
      title: "FAQ",
      source: "faq.md",
      uploadedBy: "ana",
    });
  });

  it("keeps PDF page numbers, accepts an ArrayBuffer and a custom docId", async () => {
    const store = memoryStore();
    const rag = createRAG({ embedder, llm, store });
    const pdf = makePdf(["Page one.", "Page two."]);
    const buffer = new Uint8Array(pdf).buffer; // a plain ArrayBuffer, as from file.arrayBuffer()
    await rag.ingest({ bytes: buffer, filename: "Handbook.PDF", docId: "uploads/h" });
    const hits = await store.search([1, 1], 5, { tenantId: "default" });
    expect(hits.map((h) => [h.docId, h.metadata?.page]).sort()).toEqual([
      ["uploads/h", 1],
      ["uploads/h", 2],
    ]);
  });

  it("replaces the document when the same file is uploaded again", async () => {
    const rag = createRAG({ embedder, llm, store: memoryStore() });
    await rag.ingest({ bytes: bytes("v1"), filename: "notes.txt" });
    await rag.ingest({ bytes: bytes("version two"), filename: "notes.txt" });
    expect(await rag.listDocuments()).toEqual([{ docId: "notes.txt", chunks: 1 }]);
  });

  it("explains unsupported, unreadable and oversized files", async () => {
    const rag = createRAG({
      embedder,
      llm,
      store: memoryStore(),
      loader: createFileLoader({ maxFileBytes: 50 }),
      limits: { maxTextLength: 10 },
    });
    await expect(rag.ingest({ bytes: bytes("x"), filename: "a.png" })).rejects.toThrow(
      /Unsupported file type ".png"/,
    );
    await expect(
      rag.ingest({ bytes: bytes("not a pdf"), filename: "b.pdf" }),
    ).rejects.toThrow(/Cannot load "b.pdf": unreadable PDF/);
    await expect(
      rag.ingest({ bytes: bytes("x".repeat(60)), filename: "c.txt" }),
    ).rejects.toThrow(/too large/);
    await expect(
      rag.ingest({ bytes: bytes("twenty characters!!!"), filename: "d.txt" }),
    ).rejects.toBeInstanceOf(RaglineError);
  });

  it("validates its input", async () => {
    const rag = createRAG({ embedder, llm, store: memoryStore() });
    await expect(
      rag.ingest({ bytes: "text" as unknown as Uint8Array, filename: "a.txt" }),
    ).rejects.toThrow(/Uint8Array/);
    await expect(rag.ingest({ bytes: bytes("x"), filename: " " })).rejects.toThrow(
      /needs a filename/,
    );
    const noBytes = createRAG({
      embedder,
      llm,
      store: memoryStore(),
      loader: { load: async () => ({ docs: [], skipped: [] }) },
    });
    await expect(
      noBytes.ingest({ bytes: bytes("x"), filename: "a.txt" }),
    ).rejects.toThrow(/cannot load files from memory/);
  });
});
