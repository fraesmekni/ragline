import type { EmbeddingModel, LanguageModel } from "ai";
import { RaglineError } from "../errors";
import type { CallOptions, ChatMessage, Embedder, LLM } from "../types";

/** The parts of the `ai` package this adapter calls. */
interface AiLib {
  embedMany(
    args: Record<string, unknown>,
  ): Promise<{ embeddings: number[][]; usage?: { tokens?: number } }>;
  generateText(args: Record<string, unknown>): Promise<{ text: string; usage?: AiUsage }>;
  streamText(args: Record<string, unknown>): {
    fullStream: AsyncIterable<{
      type: string;
      text?: string;
      textDelta?: string;
      error?: unknown;
      totalUsage?: AiUsage;
      usage?: AiUsage;
    }>;
  };
}

/** Token usage: `inputTokens` since AI SDK 5, `promptTokens` before. */
interface AiUsage {
  inputTokens?: number;
  outputTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
}

function reportUsage(usage: AiUsage | undefined, options?: CallOptions): void {
  if (!options?.onUsage || !usage) return;
  const input = usage.inputTokens ?? usage.promptTokens;
  const output = usage.outputTokens ?? usage.completionTokens;
  // Some providers report no usage, which the AI SDK turns into NaN or undefined.
  if (typeof input !== "number" || !Number.isFinite(input)) return;
  options.onUsage({
    inputTokens: input,
    ...(typeof output === "number" && Number.isFinite(output)
      ? { outputTokens: output }
      : {}),
  });
}

/** Loads the `ai` package on first use, so it stays an optional dependency. */
async function loadAi(): Promise<AiLib> {
  try {
    return (await import("ai")) as unknown as AiLib;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") {
      throw new Error("The AI SDK adapter needs the ai package: run `npm install ai`.", {
        cause: err,
      });
    }
    throw err;
  }
}

interface CommonOptions {
  /**
   * Retries for failed calls, handled by the AI SDK.
   * @default 2
   */
  maxRetries?: number;
  /** Extra HTTP headers for the provider. Never logged. */
  headers?: Record<string, string>;
  /** Provider-specific options, passed to the AI SDK as is. */
  providerOptions?: Record<string, Record<string, unknown>>;
}

export interface AiSdkEmbedderOptions extends CommonOptions {
  /** Output vector size, for models that support it (e.g. OpenAI text-embedding-3). */
  dimensions?: number;
  /**
   * Cache id for this model's vectors. Ragline derives one from the provider
   * and model id; set it if two setups would otherwise share an id.
   */
  id?: string;
}

export interface AiSdkChatOptions extends CommonOptions {
  /**
   * Maximum tokens in one answer.
   * @default 1024
   */
  maxOutputTokens?: number;
  /** Sampling temperature. Lower is more factual. @default the model's default */
  temperature?: number;
}

/** "openai.embedding:text-embedding-3-small", or the model string itself. */
function modelName(model: EmbeddingModel | LanguageModel): string {
  if (typeof model === "string") return model;
  return `${model.provider}:${model.modelId}`;
}

/** Wraps an AI SDK error, keeping the provider's HTTP status when there is one. */
function providerError(label: string, err: unknown): RaglineError {
  if (err instanceof RaglineError) return err;
  const message = err instanceof Error ? err.message : String(err);
  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  return new RaglineError("PROVIDER_ERROR", `${label} failed: ${message}`, {
    status: typeof status === "number" ? status : undefined,
    cause: err,
  });
}

function settings(opts: CommonOptions): Record<string, unknown> {
  return {
    maxRetries: opts.maxRetries ?? 2,
    ...(opts.headers ? { headers: opts.headers } : {}),
    ...(opts.providerOptions ? { providerOptions: opts.providerOptions } : {}),
  };
}

class AiSdkEmbedder implements Embedder {
  readonly id: string;

  constructor(
    private readonly model: EmbeddingModel,
    private readonly opts: AiSdkEmbedderOptions,
  ) {
    const dims = opts.dimensions === undefined ? "" : `:${opts.dimensions}`;
    this.id = opts.id ?? `ai-sdk:${modelName(model)}${dims}`;
  }

  async embed(texts: string[], options?: CallOptions): Promise<number[][]> {
    if (texts.length === 0) return [];
    const ai = await loadAi();
    try {
      const { embeddings, usage } = await ai.embedMany({
        model: this.model,
        values: texts,
        ...(this.opts.dimensions === undefined
          ? {}
          : { dimensions: this.opts.dimensions }),
        ...settings(this.opts),
      });
      reportUsage({ inputTokens: usage?.tokens }, options);
      return embeddings;
    } catch (err) {
      throw providerError("AI SDK embeddings request", err);
    }
  }
}

class AiSdkChat implements LLM {
  constructor(
    private readonly model: LanguageModel,
    private readonly opts: AiSdkChatOptions,
  ) {}

  /** System messages go in `system`: recent AI SDK versions reject them in `messages`. */
  private args(messages: ChatMessage[]): Record<string, unknown> {
    const system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    return {
      model: this.model,
      ...(system ? { system } : {}),
      messages: messages.filter((m) => m.role !== "system"),
      maxOutputTokens: this.opts.maxOutputTokens ?? 1024,
      ...(this.opts.temperature === undefined
        ? {}
        : { temperature: this.opts.temperature }),
      ...settings(this.opts),
    };
  }

  async generate(messages: ChatMessage[], options?: CallOptions): Promise<string> {
    const ai = await loadAi();
    try {
      const { text, usage } = await ai.generateText(this.args(messages));
      reportUsage(usage, options);
      return text;
    } catch (err) {
      throw providerError("AI SDK chat request", err);
    }
  }

  async *stream(messages: ChatMessage[], options?: CallOptions): AsyncIterable<string> {
    const ai = await loadAi();
    let result;
    try {
      // Errors arrive as stream parts; silence the AI SDK's own console logging.
      result = ai.streamText({ ...this.args(messages), onError: () => {} });
    } catch (err) {
      throw providerError("AI SDK chat stream", err);
    }
    for await (const part of result.fullStream) {
      if (part.type === "error") throw providerError("AI SDK chat stream", part.error);
      // `totalUsage` since AI SDK 5 (all steps), `usage` before.
      if (part.type === "finish") reportUsage(part.totalUsage ?? part.usage, options);
      if (part.type === "text-delta") {
        // `text` since AI SDK 5, `textDelta` before.
        const text = part.text ?? part.textDelta;
        if (text) yield text;
      }
    }
  }
}

/**
 * Use any [Vercel AI SDK](https://ai-sdk.dev) model with Ragline: OpenAI,
 * Anthropic, Google, Mistral, Amazon Bedrock and every other AI SDK provider.
 * Needs the `ai` package and the provider package, e.g.
 * `npm install ai @ai-sdk/anthropic`.
 *
 * @example
 * import { openai } from "@ai-sdk/openai";
 * import { anthropic } from "@ai-sdk/anthropic";
 *
 * createRAG({
 *   embedder: aiSdk.embedder(openai.embedding("text-embedding-3-small")),
 *   llm: aiSdk.chat(anthropic("claude-sonnet-5-6")),
 *   store,
 * });
 */
export const aiSdk = {
  /** An embedder from an AI SDK embedding model. */
  embedder(model: EmbeddingModel, opts: AiSdkEmbedderOptions = {}): Embedder {
    return new AiSdkEmbedder(model, opts);
  },

  /** A chat model from an AI SDK language model. */
  chat(model: LanguageModel, opts: AiSdkChatOptions = {}): LLM {
    return new AiSdkChat(model, opts);
  },
};
