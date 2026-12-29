import { APICallError } from "ai";
import {
  convertArrayToReadableStream,
  MockEmbeddingModelV4,
  MockLanguageModelV4,
} from "ai/test";
import { describe, expect, it } from "vitest";
import { aiSdk } from "../src/ai-sdk";
import { RaglineError } from "../src/errors";
import { createRAG } from "../src/index";
import { memoryStore } from "../src/memory";
import type { ChatMessage } from "../src/types";

const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 2, text: 2, reasoning: undefined },
};
const stop = { unified: "stop" as const, raw: "stop" };

function embeddingModel(vectors: number[][] | Error) {
  return new MockEmbeddingModelV4({
    provider: "test.embedding",
    modelId: "embed-1",
    maxEmbeddingsPerCall: 100,
    doEmbed: async ({ values }) => {
      if (vectors instanceof Error) throw vectors;
      return {
        embeddings: values.map((_, i) => vectors[i % vectors.length]),
        warnings: [],
      };
    },
  });
}

function textModel(text: string) {
  return new MockLanguageModelV4({
    provider: "test.chat",
    modelId: "chat-1",
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: stop,
      usage,
      warnings: [],
    }),
    doStream: async () => ({
      stream: convertArrayToReadableStream([
        { type: "text-start", id: "t" },
        ...text.split(" ").map((word, i) => ({
          type: "text-delta" as const,
          id: "t",
          delta: i === 0 ? word : ` ${word}`,
        })),
        { type: "text-end", id: "t" },
        { type: "finish", finishReason: stop, usage },
      ]),
    }),
  });
}

const messages: ChatMessage[] = [
  { role: "system", content: "Answer from the sources." },
  { role: "user", content: "What is it?" },
];

describe("aiSdk.embedder", () => {
  it("embeds a batch through the AI SDK", async () => {
    const model = embeddingModel([[0.1, 0.2]]);
    const embedder = aiSdk.embedder(model);
    expect(await embedder.embed(["a", "b"])).toEqual([
      [0.1, 0.2],
      [0.1, 0.2],
    ]);
    expect(model.doEmbedCalls[0].values).toEqual(["a", "b"]);
  });

  it("derives a cache id from the provider, model and dimensions", () => {
    expect(aiSdk.embedder(embeddingModel([[1]])).id).toBe(
      "ai-sdk:test.embedding:embed-1",
    );
    expect(aiSdk.embedder(embeddingModel([[1]]), { dimensions: 256 }).id).toBe(
      "ai-sdk:test.embedding:embed-1:256",
    );
    expect(aiSdk.embedder("openai/text-embedding-3-small").id).toBe(
      "ai-sdk:openai/text-embedding-3-small",
    );
    expect(aiSdk.embedder(embeddingModel([[1]]), { id: "mine" }).id).toBe("mine");
  });

  it("skips the call for an empty batch", async () => {
    const model = embeddingModel([[1]]);
    expect(await aiSdk.embedder(model).embed([])).toEqual([]);
    expect(model.doEmbedCalls).toHaveLength(0);
  });

  it("wraps provider errors with their status, and masks secrets", async () => {
    const apiError = new APICallError({
      message: "Incorrect API key sk-abcdefghijklmnop",
      url: "https://api.example.com",
      requestBodyValues: {},
      statusCode: 401,
      isRetryable: false,
    });
    const err = await aiSdk
      .embedder(embeddingModel(apiError), { maxRetries: 0 })
      .embed(["a"])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RaglineError);
    expect((err as RaglineError).code).toBe("PROVIDER_ERROR");
    expect((err as RaglineError).status).toBe(401);
    expect((err as RaglineError).message).toMatch(/AI SDK embeddings request failed/);
    expect((err as RaglineError).message).not.toMatch(/abcdefghijklmnop/);
  });
});

describe("aiSdk.chat", () => {
  it("generates text, with the system prompt passed separately", async () => {
    const model = textModel("It is a tent.");
    expect(await aiSdk.chat(model).generate(messages)).toBe("It is a tent.");
    const call = model.doGenerateCalls[0];
    expect(call.prompt[0]).toEqual({
      role: "system",
      content: "Answer from the sources.",
    });
    expect(call.prompt[1]).toMatchObject({ role: "user" });
    expect(call.maxOutputTokens).toBe(1024);
  });

  it("passes maxOutputTokens and temperature", async () => {
    const model = textModel("ok");
    await aiSdk
      .chat(model, { maxOutputTokens: 300, temperature: 0.2 })
      .generate(messages);
    expect(model.doGenerateCalls[0].maxOutputTokens).toBe(300);
    expect(model.doGenerateCalls[0].temperature).toBe(0.2);
  });

  it("streams text deltas", async () => {
    const tokens: string[] = [];
    for await (const t of aiSdk.chat(textModel("a small tent")).stream(messages)) {
      tokens.push(t);
    }
    expect(tokens.join("")).toBe("a small tent");
    expect(tokens.length).toBeGreaterThan(1);
  });

  it("throws stream errors instead of ending silently", async () => {
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: convertArrayToReadableStream([
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: "par" },
          { type: "error", error: new Error("overloaded") },
        ]),
      }),
    });
    const tokens: string[] = [];
    const run = async () => {
      for await (const t of aiSdk.chat(model, { maxRetries: 0 }).stream(messages)) {
        tokens.push(t);
      }
    };
    await expect(run()).rejects.toThrow(/AI SDK chat stream failed: overloaded/);
    expect(tokens).toEqual(["par"]);
  });

  it("wraps generate errors", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("model not found");
      },
    });
    await expect(aiSdk.chat(model, { maxRetries: 0 }).generate(messages)).rejects.toThrow(
      /AI SDK chat request failed: model not found/,
    );
  });
});

describe("aiSdk with createRAG", () => {
  it("runs the whole pipeline on AI SDK models", async () => {
    const rag = createRAG({
      embedder: aiSdk.embedder(embeddingModel([[1, 0]])),
      llm: aiSdk.chat(textModel("The tent is rated to -20 °C [1].")),
      store: memoryStore(),
    });
    await rag.ingest({ text: "The Alpine 2 Tent is rated to -20 °C.", docId: "alpine" });
    const answer = await rag.query("How cold can the tent go?");
    expect(answer.text).toBe("The tent is rated to -20 °C [1].");
    expect(answer.sources[0].docId).toBe("alpine");
  });
});
