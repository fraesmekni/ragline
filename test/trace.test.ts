import {
  convertArrayToReadableStream,
  MockEmbeddingModelV4,
  MockLanguageModelV4,
} from "ai/test";
import { describe, expect, it } from "vitest";
import { aiSdk } from "../src/ai-sdk";
import { createRAG, formatTrace } from "../src/index";
import type { QueryTrace } from "../src/index";
import { memoryStore } from "../src/memory";
import { ollama } from "../src/ollama";
import { openAI } from "../src/openai";
import { llmReranker } from "../src/rerank";
import type { CallOptions, ChatMessage, Embedder, LLM, Usage } from "../src/types";

/** Reads a stream to the end. */
async function drain(stream: AsyncIterable<string>): Promise<void> {
  const iterator = stream[Symbol.asyncIterator]();
  while (!(await iterator.next()).done);
}

/** Encodes a few keywords, so "cat" questions find "cat" passages. */
function embedder(usage?: Usage): Embedder & { options: (CallOptions | undefined)[] } {
  const options: (CallOptions | undefined)[] = [];
  return {
    options,
    async embed(texts, opts) {
      options.push(opts);
      if (usage) opts?.onUsage?.(usage);
      return texts.map((t) => {
        const lower = t.toLowerCase();
        return [lower.includes("cat") ? 1 : 0, lower.includes("dog") ? 1 : 0, 0.1];
      });
    },
  };
}

/** A chat model that answers "Cats purr. [1]" and reports `usage` when given. */
function chat(usage?: Usage): LLM & { options: (CallOptions | undefined)[] } {
  const options: (CallOptions | undefined)[] = [];
  return {
    options,
    async generate(_messages: ChatMessage[], opts?: CallOptions) {
      options.push(opts);
      if (usage) opts?.onUsage?.(usage);
      return "Cats purr. [1]";
    },
    async *stream(_messages: ChatMessage[], opts?: CallOptions) {
      options.push(opts);
      yield "Cats ";
      yield "purr.";
      if (usage) opts?.onUsage?.(usage);
    },
  };
}

async function pipeline(config: Partial<Parameters<typeof createRAG>[0]> = {}) {
  const traces: QueryTrace[] = [];
  const rag = createRAG({
    embedder: embedder({ inputTokens: 5 }),
    store: memoryStore(),
    llm: chat({ inputTokens: 300, outputTokens: 20 }),
    chunker: { chunk: (t) => t.split(". ") },
    onTrace: (trace) => {
      traces.push(trace);
    },
    ...config,
  });
  await rag.ingest({
    text: "Cats purr when happy. Dogs bark at strangers",
    docId: "pets",
  });
  return { rag, traces };
}

describe("onTrace", () => {
  it("reports the steps, sources, tokens and cost of a query", async () => {
    const { rag, traces } = await pipeline({
      prices: { embedding: 0.02, input: 0.15, output: 0.6 },
    });
    const answer = await rag.query("Do cats purr?", { topK: 1 });

    expect(traces).toHaveLength(1);
    const trace = traces[0];
    expect(trace).toMatchObject({
      kind: "query",
      tenantId: "default",
      question: "Do cats purr?",
      stream: false,
      answerLength: answer.text.length,
      rerankCalls: 0,
      sources: [{ id: "pets#0", docId: "pets" }],
      tokens: {
        embedding: 5,
        input: 300,
        output: 20,
        rerankInput: 0,
        rerankOutput: 0,
        estimated: false,
      },
    });
    expect(trace.sources[0]).not.toHaveProperty("text");
    expect(trace.searchQuestion).toBeUndefined();
    expect(trace.error).toBeUndefined();
    expect(Object.keys(trace.timings).sort()).toEqual([
      "answerMs",
      "embedMs",
      "searchMs",
    ]);
    expect(trace.totalMs).toBeGreaterThanOrEqual(0);
    expect(trace.startedAt).toBeInstanceOf(Date);
    expect(trace.cost).toBeCloseTo((5 * 0.02 + 300 * 0.15 + 20 * 0.6) / 1_000_000, 12);
  });

  it("estimates the tokens when a provider does not report them", async () => {
    const { rag, traces } = await pipeline({ embedder: embedder(), llm: chat() });
    await rag.query("Do cats purr?");
    const { tokens } = traces[0];
    expect(tokens.estimated).toBe(true);
    expect(tokens.embedding).toBe(Math.ceil("Do cats purr?".length / 4));
    expect(tokens.input).toBeGreaterThan(50); // the system prompt alone
    expect(tokens.output).toBe(Math.ceil("Cats purr. [1]".length / 4));
  });

  it("passes no options to the providers without onTrace", async () => {
    const e = embedder();
    const llm = chat();
    const rag = createRAG({ embedder: e, store: memoryStore(), llm });
    await rag.ingest({ text: "Cats purr." });
    await rag.query("Do cats purr?");
    await drain((await rag.query("Cats?", { stream: true })).textStream);
    expect(e.options).toEqual([undefined, undefined, undefined]);
    expect(llm.options).toEqual([undefined, undefined]);
  });

  it("traces a stream when it ends, with the time to the first token", async () => {
    const { rag, traces } = await pipeline();
    const { textStream } = await rag.query("Do cats purr?", { stream: true });
    expect(traces).toHaveLength(0);
    let text = "";
    for await (const token of textStream) text += token;
    expect(traces).toHaveLength(1);
    expect(traces[0]).toMatchObject({
      stream: true,
      answerLength: text.length,
      tokens: { input: 300, output: 20, estimated: false },
    });
    expect(traces[0].timings.firstTokenMs).toBeGreaterThanOrEqual(0);
    expect(traces[0].timings.answerMs).toBeGreaterThanOrEqual(0);
  });

  it("traces a stream the caller stops early", async () => {
    const { rag, traces } = await pipeline();
    const { textStream } = await rag.query("Do cats purr?", { stream: true });
    const iterator = textStream[Symbol.asyncIterator]();
    await iterator.next();
    await iterator.return?.();
    expect(traces).toHaveLength(1);
    expect(traces[0].answerLength).toBe("Cats ".length);
    expect(traces[0].tokens.estimated).toBe(true); // stopped before the usage arrived
  });

  it("traces failed queries with the error, and still throws", async () => {
    const broken: LLM = {
      async generate() {
        throw new Error("model down");
      },
      // eslint-disable-next-line require-yield
      async *stream() {
        throw new Error("stream down");
      },
    };
    const { rag, traces } = await pipeline({ llm: broken });
    await expect(rag.query("Do cats purr?")).rejects.toThrow("model down");
    const { textStream } = await rag.query("Do cats purr?", { stream: true });
    await expect(async () => {
      await drain(textStream);
    }).rejects.toThrow("stream down");

    expect(traces.map((t) => t.error?.message)).toEqual(["model down", "stream down"]);
    expect(traces[0].sources).toHaveLength(2); // the search worked
    expect(traces[0].answerLength).toBeUndefined();
  });

  it("traces rate-limited queries with their code, but not invalid calls", async () => {
    const { rag, traces } = await pipeline({ limits: { maxQueriesPerMinute: 1 } });
    await expect(rag.query("")).rejects.toThrow();
    await expect(rag.query("Cats?", { topK: 0 })).rejects.toThrow();
    await rag.query("Cats?");
    await expect(rag.query("Cats?")).rejects.toThrow();
    expect(traces).toHaveLength(2);
    expect(traces[1].error?.code).toBe("RATE_LIMITED");
  });

  it("ignores errors thrown or rejected by onTrace", async () => {
    for (const onTrace of [
      () => {
        throw new Error("logger broke");
      },
      () => Promise.reject(new Error("logger broke")),
    ]) {
      const { rag } = await pipeline({ onTrace });
      await expect(rag.query("Do cats purr?")).resolves.toMatchObject({
        text: "Cats purr. [1]",
      });
    }
  });

  it("traces retrieve(), rewritten follow-ups and an LLM reranker", async () => {
    const llm = chat({ inputTokens: 100, outputTokens: 3 });
    const scorer: LLM = {
      async generate(messages, opts) {
        opts?.onUsage?.({ inputTokens: 40, outputTokens: 1 });
        return messages[1].content.includes("Cats") ? "9" : "1";
      },
      stream: llm.stream,
    };
    const { rag, traces } = await pipeline({
      llm,
      reranker: llmReranker(scorer),
      prices: { input: 1, output: 2, rerank: 0.001 },
    });
    await rag.retrieve("Do they purr?", {
      history: [
        { role: "user", content: "Tell me about cats" },
        { role: "assistant", content: "Cats are pets." },
      ],
    });

    const trace = traces[0];
    expect(trace.kind).toBe("retrieve");
    expect(trace.searchQuestion).toBe("Cats purr. [1]"); // the fake's "rewrite"
    expect(trace.timings.rewriteMs).toBeGreaterThanOrEqual(0);
    expect(trace.timings.rerankMs).toBeGreaterThanOrEqual(0);
    expect(trace.timings.answerMs).toBeUndefined();
    expect(trace.rerankCalls).toBe(1);
    expect(trace.tokens).toMatchObject({
      input: 100,
      output: 3,
      rerankInput: 80, // two passages, one call each
      rerankOutput: 2,
    });
    expect(trace.sources[0].rerankScore).toBe(0.9);
    expect(trace.cost).toBeCloseTo((5 * 0 + 180 * 1 + 5 * 2) / 1_000_000 + 0.001, 12);
    expect(trace.answerLength).toBeUndefined();
  });

  it("marks keyword matches of a hybrid search", async () => {
    const { rag, traces } = await pipeline({ hybrid: true });
    await rag.retrieve("strangers");
    expect(traces[0].sources).toContainEqual(
      expect.objectContaining({ docId: "pets", keywordMatch: true }),
    );
  });
});

describe("formatTrace", () => {
  const base: QueryTrace = {
    kind: "query",
    tenantId: "default",
    question: "What is the refund policy?",
    stream: false,
    startedAt: new Date(0),
    totalMs: 1240,
    timings: { embedMs: 81, searchMs: 12, answerMs: 1140 },
    sources: [{ id: "a#0", docId: "a", score: 0.8 }],
    tokens: {
      embedding: 7,
      input: 1400,
      output: 123,
      rerankInput: 0,
      rerankOutput: 0,
      estimated: false,
    },
    rerankCalls: 0,
  };

  it("writes one readable line", () => {
    expect(formatTrace({ ...base, cost: 0.000311 })).toBe(
      'query "What is the refund policy?" 1.24 s (embed 81 ms, search 12 ms, answer 1.14 s)' +
        " · 1 source · 1,530 tokens · $0.00031",
    );
  });

  it("shows estimates, errors and long questions", () => {
    const line = formatTrace({
      ...base,
      question: "x".repeat(100),
      tokens: { ...base.tokens, estimated: true },
      sources: [],
      error: { message: "Too many queries", code: "RATE_LIMITED" },
    });
    expect(line).toContain(`"${"x".repeat(57)}..."`);
    expect(line).toContain("0 sources · ~1,530 tokens");
    expect(line).toContain("failed (RATE_LIMITED): Too many queries");
  });
});

describe("providers report their usage", () => {
  function fakeFetch(...responses: Response[]) {
    const bodies: Record<string, unknown>[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return responses.shift();
    }) as unknown as typeof globalThis.fetch;
    return { fetch, bodies };
  }
  const json = (body: unknown) => new Response(JSON.stringify(body));
  const text = (body: string) => new Response(body);
  const collect = () => {
    const seen: Usage[] = [];
    return { seen, options: { onUsage: (u: Usage) => seen.push(u) } };
  };
  const messages: ChatMessage[] = [{ role: "user", content: "Hi" }];

  it("OpenAI", async () => {
    const { fetch, bodies } = fakeFetch(
      json({ data: [{ index: 0, embedding: [1] }], usage: { prompt_tokens: 4 } }),
      json({
        choices: [{ message: { content: "Hello" } }],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      }),
      text(
        'data: {"choices":[{"delta":{"content":"He"}}]}\n\n' +
          'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":3}}\n\n' +
          "data: [DONE]\n\n",
      ),
      text('data: {"choices":[{"delta":{"content":"He"}}]}\n\ndata: [DONE]\n\n'),
    );
    const u = collect();
    await openAI.embedder(undefined, { apiKey: "k", fetch }).embed(["a"], u.options);
    const llm = openAI.chat(undefined, { apiKey: "k", fetch });
    await llm.generate(messages, u.options);
    await drain(llm.stream(messages, u.options));
    await drain(llm.stream(messages));

    expect(u.seen).toEqual([
      { inputTokens: 4 },
      { inputTokens: 10, outputTokens: 2 },
      { inputTokens: 11, outputTokens: 3 },
    ]);
    expect(bodies[2].stream_options).toEqual({ include_usage: true });
    expect(bodies[3]).not.toHaveProperty("stream_options");
  });

  it("OpenAI-compatible servers can turn off stream usage", async () => {
    const { fetch, bodies } = fakeFetch(text("data: [DONE]\n\n"));
    const u = collect();
    const llm = openAI.chat(undefined, { apiKey: "k", fetch, streamUsage: false });
    await drain(llm.stream(messages, u.options));
    expect(bodies[0]).not.toHaveProperty("stream_options");
  });

  it("Ollama", async () => {
    const { fetch } = fakeFetch(
      json({ embeddings: [[1]], prompt_eval_count: 4 }),
      json({
        message: { content: "Hello" },
        done: true,
        prompt_eval_count: 10,
        eval_count: 2,
      }),
      text(
        '{"message":{"content":"He"}}\n' +
          '{"message":{"content":""},"done":true,"prompt_eval_count":11,"eval_count":3}\n',
      ),
    );
    const u = collect();
    await ollama.embedder(undefined, { fetch }).embed(["a"], u.options);
    const llm = ollama.chat(undefined, { fetch });
    await llm.generate(messages, u.options);
    await drain(llm.stream(messages, u.options));
    expect(u.seen).toEqual([
      { inputTokens: 4 },
      { inputTokens: 10, outputTokens: 2 },
      { inputTokens: 11, outputTokens: 3 },
    ]);
  });

  it("the AI SDK", async () => {
    const usage = {
      inputTokens: {
        total: 10,
        noCache: 10,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: { total: 2, text: 2, reasoning: undefined },
    };
    const stop = { unified: "stop" as const, raw: "stop" };
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "Hello" }],
        finishReason: stop,
        usage,
        warnings: [],
      }),
      doStream: async () => ({
        stream: convertArrayToReadableStream([
          { type: "text-start", id: "t" },
          { type: "text-delta" as const, id: "t", delta: "Hello" },
          { type: "text-end", id: "t" },
          { type: "finish", finishReason: stop, usage },
        ]),
      }),
    });
    const embeddingModel = new MockEmbeddingModelV4({
      doEmbed: async ({ values }) => ({
        embeddings: values.map(() => [1]),
        usage: { tokens: 4 },
        warnings: [],
      }),
    });
    const u = collect();
    await aiSdk.embedder(embeddingModel).embed(["a"], u.options);
    const llm = aiSdk.chat(model);
    await llm.generate(messages, u.options);
    await drain(llm.stream(messages, u.options));
    expect(u.seen).toEqual([
      { inputTokens: 4 },
      { inputTokens: 10, outputTokens: 2 },
      { inputTokens: 10, outputTokens: 2 },
    ]);
  });
});
