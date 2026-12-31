import { RaglineError } from "../errors";
import type { CallOptions, ChatMessage, Embedder, LLM } from "../types";
import { fetchWithRetry } from "./http";
import type { RetryOptions } from "./http";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";

export interface ProviderOptions {
  /** API key. Falls back to `process.env.OPENAI_API_KEY`. Never logged. */
  apiKey?: string;
  /** For OpenAI-compatible APIs (Azure, gateways, local servers). */
  baseURL?: string;
  /**
   * Retries for rate limits (429), server errors (5xx) and network errors,
   * with exponential backoff that honors `Retry-After`.
   * @default 3
   */
  maxRetries?: number;
  /**
   * Time to wait for the provider to start answering, per attempt, in ms.
   * @default 60_000
   */
  timeoutMs?: number;
  /** Overridable for tests. */
  fetch?: typeof fetch;
}

export interface ChatOptions extends ProviderOptions {
  /**
   * Maximum tokens in one answer: a cap on the cost of every query.
   * @default 1024
   */
  maxOutputTokens?: number;
  /** Sampling temperature. Lower is more factual. @default the provider's default */
  temperature?: number;
  /**
   * With `onTrace`, ask for the token usage of streamed answers
   * (`stream_options`). Set to false for an OpenAI-compatible server that
   * rejects it: the tokens of streams are then estimated.
   * @default true
   */
  streamUsage?: boolean;
}

interface Connection {
  apiKey: string;
  baseURL: string;
  retry: RetryOptions;
}

function connect(opts: ProviderOptions): Connection {
  const apiKey = opts.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OpenAI API key missing. Set OPENAI_API_KEY or pass { apiKey }.");
  }
  return {
    apiKey,
    baseURL: (opts.baseURL ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
    retry: {
      maxRetries: opts.maxRetries ?? 3,
      timeoutMs: opts.timeoutMs ?? 60_000,
      fetch: opts.fetch,
    },
  };
}

function post(conn: Connection, path: string, body: unknown, label: string) {
  return fetchWithRetry(
    `${conn.baseURL}${path}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${conn.apiKey}`,
      },
      body: JSON.stringify(body),
    },
    label,
    conn.retry,
  );
}

interface OpenAIUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

function reportUsage(usage: OpenAIUsage | undefined, options?: CallOptions): void {
  if (!options?.onUsage || typeof usage?.prompt_tokens !== "number") return;
  options.onUsage({
    inputTokens: usage.prompt_tokens,
    ...(typeof usage.completion_tokens === "number"
      ? { outputTokens: usage.completion_tokens }
      : {}),
  });
}

class OpenAIEmbedder implements Embedder {
  readonly id: string;

  constructor(
    private readonly model: string,
    private readonly conn: Connection,
  ) {
    this.id = `openai:${model}`;
  }

  async embed(texts: string[], options?: CallOptions): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await post(
      this.conn,
      "/embeddings",
      { model: this.model, input: texts },
      "OpenAI embeddings request",
    );
    const json = (await res.json()) as {
      data?: { index: number; embedding: number[] }[];
      usage?: OpenAIUsage;
    };
    if (!Array.isArray(json.data) || json.data.length !== texts.length) {
      throw new RaglineError(
        "PROVIDER_ERROR",
        "OpenAI returned an unexpected embeddings response.",
      );
    }
    reportUsage(json.usage, options);
    // Order by index: the API does not promise to keep the input order.
    return [...json.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }
}

class OpenAIChat implements LLM {
  constructor(
    private readonly model: string,
    private readonly conn: Connection,
    private readonly opts: ChatOptions,
  ) {}

  private body(messages: ChatMessage[], stream: boolean, options?: CallOptions) {
    return {
      model: this.model,
      messages,
      max_completion_tokens: this.opts.maxOutputTokens ?? 1024,
      ...(this.opts.temperature === undefined
        ? {}
        : { temperature: this.opts.temperature }),
      ...(stream ? { stream: true } : {}),
      // The last chunk then carries the usage. Only asked for when someone listens.
      ...(stream && options?.onUsage && this.opts.streamUsage !== false
        ? { stream_options: { include_usage: true } }
        : {}),
    };
  }

  async generate(messages: ChatMessage[], options?: CallOptions): Promise<string> {
    const res = await post(
      this.conn,
      "/chat/completions",
      this.body(messages, false),
      "OpenAI chat request",
    );
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: OpenAIUsage;
    };
    reportUsage(json.usage, options);
    return json.choices?.[0]?.message?.content ?? "";
  }

  async *stream(messages: ChatMessage[], options?: CallOptions): AsyncIterable<string> {
    const res = await post(
      this.conn,
      "/chat/completions",
      this.body(messages, true, options),
      "OpenAI chat stream",
    );
    if (!res.body)
      throw new RaglineError("PROVIDER_ERROR", "OpenAI chat stream had no body.");

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const data = trimmed.slice(5).trim();
          if (data === "[DONE]") return;
          let delta: string | undefined;
          try {
            const json = JSON.parse(data) as {
              choices?: { delta?: { content?: string } }[];
              usage?: OpenAIUsage | null;
            };
            delta = json.choices?.[0]?.delta?.content;
            if (json.usage) reportUsage(json.usage, options);
          } catch {
            continue; // keep-alive or a partial line
          }
          if (delta) yield delta;
        }
      }
    } finally {
      // Stop the download if the caller breaks out of the loop early.
      await reader.cancel().catch(() => {});
    }
  }
}

/** Factory for OpenAI embedders and chat models. */
export const openAI = {
  /** An embedder, e.g. `openAI.embedder("text-embedding-3-small")`. */
  embedder(model = "text-embedding-3-small", opts: ProviderOptions = {}): Embedder {
    return new OpenAIEmbedder(model, connect(opts));
  },

  /** A chat model, e.g. `openAI.chat("gpt-4o-mini", { maxOutputTokens: 500 })`. */
  chat(model = "gpt-4o-mini", opts: ChatOptions = {}): LLM {
    return new OpenAIChat(model, connect(opts), opts);
  },
};
