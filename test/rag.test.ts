import { describe, expect, it } from "vitest";
import { createRAG } from "../src/index";
import { memoryStore } from "../src/memory";
import type { ChatMessage, Embedder, LLM } from "../src/types";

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

const fakeLLM: LLM = {
  async generate(messages: ChatMessage[]) {
    // Echo the retrieved context length so tests can assert grounding happened.
    const system = messages.find((m) => m.role === "system")?.content.toLowerCase() ?? "";
    return system.includes("cat") ? "Cats are independent pets. [1]" : "I don't know.";
  },
  async *stream() {
    yield "Cats ";
    yield "are ";
    yield "great.";
  },
};

describe("createRAG", () => {
  it("ingests raw text and reports counts", async () => {
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm: fakeLLM });
    const result = await rag.ingest(
      "Cats are independent. Dogs are loyal. Fish are quiet.",
    );
    expect(result.documents).toBe(1);
    expect(result.chunks).toBeGreaterThan(0);
  });

  it("retrieves the most relevant chunk for a query", async () => {
    const rag = createRAG({
      embedder: fakeEmbedder,
      store: memoryStore(),
      llm: fakeLLM,
      chunker: {
        chunk: (t) =>
          t
            .split(". ")
            .map((s) => s.trim())
            .filter(Boolean),
      },
    });
    await rag.ingest("Cats are independent. Dogs are loyal. Fish are quiet.");
    const answer = await rag.query("tell me about cats");
    expect(answer.sources.length).toBeGreaterThan(0);
    expect(answer.sources[0].text.toLowerCase()).toContain("cat");
    expect(answer.text).toContain("[1]");
  });

  it("isolates by tenantId", async () => {
    const store = memoryStore();
    const acme = createRAG({
      embedder: fakeEmbedder,
      store,
      llm: fakeLLM,
      tenantId: "acme",
    });
    const other = createRAG({
      embedder: fakeEmbedder,
      store,
      llm: fakeLLM,
      tenantId: "other",
    });
    await acme.ingest("Cats are independent.");
    const answer = await other.query("cats");
    expect(answer.sources.length).toBe(0);
  });

  it("streams tokens", async () => {
    const rag = createRAG({ embedder: fakeEmbedder, store: memoryStore(), llm: fakeLLM });
    await rag.ingest("Cats are independent.");
    let out = "";
    for await (const token of rag.stream("cats")) out += token;
    expect(out).toBe("Cats are great.");
  });
});
