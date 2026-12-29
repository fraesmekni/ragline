import { RaglineError } from "../errors";
import type { ChatMessage, Embedder, LLM } from "../types";
import { fetchWithRetry } from "./http";
import type { RetryOptions } from "./http";

const DEFAULT_HOST = "http://localhost:11434";

export interface OllamaOptions {
  /**
   * Where Ollama runs. Falls back to `process.env.OLLAMA_HOST`, then the local
   * default.
   * @default "http://localhost:11434"
   */
  host?: string;
  /**
   * Extra HTTP headers, e.g. `{ Authorization: "Bearer ..." }` for an Ollama
   * server behind a proxy. Never logged.
   */
  headers?: Record<string, string>;
  /**
   * Retries for server and network errors, with exponential backoff.
   * @default 2
   */
  maxRetries?: number;
  /**
   * Time to wait for Ollama to start answering, per attempt, in ms. Local
   * models can be slow to load on first use, so this is longer than for
   * hosted APIs.
   * @default 300_000
   */
  timeoutMs?: number;
  /**
   * How long Ollama keeps the model in memory after a request, e.g. "10m".
   * @default Ollama's own default (5 minutes)
   */
  keepAlive?: string;
  /** Overridable for tests. */
  fetch?: typeof fetch;
}

export interface OllamaChatOptions extends OllamaOptions {
  /**
   * Maximum tokens in one answer.
   * @default 1024
   */
  maxOutputTokens?: number;
  /** Sampling temperature. Lower is more factual. @default the model's default */
  temperature?: number;
  /**
   * Context window in tokens. Raise it if you retrieve many or long chunks:
   * Ollama silently cuts prompts that do not fit.
   * @default the model's default
   */
  contextLength?: number;
}

interface Connection {
  host: string;
  headers: Record<string, string>;
  retry: RetryOptions;
  keepAlive?: string;
}

/** Accepts "localhost:11434" or "0.0.0.0:11434" too, as `OLLAMA_HOST` often holds. */
export function normalizeHost(host: string): string {
  let url = host.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  // 0.0.0.0 is where a server listens, not an address to connect to.
  return url.replace(/^(https?:\/\/)0\.0\.0\.0(?=[:/]|$)/i, "$1127.0.0.1");
}

function connect(opts: OllamaOptions): Connection {
  return {
    host: normalizeHost(opts.host ?? process.env.OLLAMA_HOST ?? DEFAULT_HOST),
    headers: opts.headers ?? {},
    keepAlive: opts.keepAlive,
    retry: {
      maxRetries: opts.maxRetries ?? 2,
      timeoutMs: opts.timeoutMs ?? 300_000,
      fetch: opts.fetch,
    },
  };
}

/** Adds the next step to the errors people hit most with a local server. */
function withHint(err: unknown, conn: Connection, model: string): unknown {
  if (!(err instanceof RaglineError)) return err;
  let hint = "";
  if (err.status === undefined && /network error/.test(err.message)) {
    hint = ` Is Ollama running at ${conn.host}? Start it with \`ollama serve\`, or open the Ollama app.`;
  } else if (err.status === 404) {
    hint = ` Download the model first: \`ollama pull ${model}\`.`;
  }
  return hint
    ? new RaglineError(err.code, err.message + hint, { status: err.status, cause: err })
    : err;
}

async function post(
  conn: Connection,
  path: string,
  body: unknown,
  label: string,
  model: string,
): Promise<Response> {
  try {
    return await fetchWithRetry(
      `${conn.host}${path}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...conn.headers },
        body: JSON.stringify({
          ...(body as object),
          ...(conn.keepAlive ? { keep_alive: conn.keepAlive } : {}),
        }),
      },
      label,
      conn.retry,
    );
  } catch (err) {
    throw withHint(err, conn, model);
  }
}

class OllamaEmbedder implements Embedder {
  readonly id: string;

  constructor(
    private readonly model: string,
    private readonly conn: Connection,
  ) {
    this.id = `ollama:${model}`;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await post(
      this.conn,
      "/api/embed",
      { model: this.model, input: texts },
      "Ollama embeddings request",
      this.model,
    );
    const json = (await res.json()) as { embeddings?: number[][] };
    if (!Array.isArray(json.embeddings) || json.embeddings.length !== texts.length) {
      throw new RaglineError(
        "PROVIDER_ERROR",
        "Ollama returned an unexpected embeddings response. Is this an embedding model, " +
          "e.g. nomic-embed-text?",
      );
    }
    return json.embeddings;
  }
}

interface ChatChunk {
  message?: { content?: string };
  done?: boolean;
  error?: string;
}

class OllamaChat implements LLM {
  constructor(
    private readonly model: string,
    private readonly conn: Connection,
    private readonly opts: OllamaChatOptions,
  ) {}

  private body(messages: ChatMessage[], stream: boolean) {
    return {
      model: this.model,
      messages,
      stream,
      options: {
        num_predict: this.opts.maxOutputTokens ?? 1024,
        ...(this.opts.temperature === undefined
          ? {}
          : { temperature: this.opts.temperature }),
        ...(this.opts.contextLength === undefined
          ? {}
          : { num_ctx: this.opts.contextLength }),
      },
    };
  }

  async generate(messages: ChatMessage[]): Promise<string> {
    const res = await post(
      this.conn,
      "/api/chat",
      this.body(messages, false),
      "Ollama chat request",
      this.model,
    );
    const json = (await res.json()) as ChatChunk;
    if (json.error) throw new RaglineError("PROVIDER_ERROR", `Ollama: ${json.error}`);
    return json.message?.content ?? "";
  }

  async *stream(messages: ChatMessage[]): AsyncIterable<string> {
    const res = await post(
      this.conn,
      "/api/chat",
      this.body(messages, true),
      "Ollama chat stream",
      this.model,
    );
    if (!res.body)
      throw new RaglineError("PROVIDER_ERROR", "Ollama chat stream had no body.");

    // Ollama streams one JSON object per line.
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
          if (!line.trim()) continue;
          let chunk: ChatChunk;
          try {
            chunk = JSON.parse(line) as ChatChunk;
          } catch {
            continue; // not a complete JSON line
          }
          if (chunk.error) {
            throw new RaglineError("PROVIDER_ERROR", `Ollama: ${chunk.error}`);
          }
          if (chunk.message?.content) yield chunk.message.content;
          if (chunk.done) return;
        }
      }
    } finally {
      // Stop generating if the caller breaks out of the loop early.
      await reader.cancel().catch(() => {});
    }
  }
}

/**
 * Factory for Ollama embedders and chat models: free, local models with no
 * API key. Install Ollama from https://ollama.com, then pull the models, e.g.
 * `ollama pull nomic-embed-text` and `ollama pull llama3.2`.
 */
export const ollama = {
  /** An embedder, e.g. `ollama.embedder("nomic-embed-text")`. */
  embedder(model = "nomic-embed-text", opts: OllamaOptions = {}): Embedder {
    return new OllamaEmbedder(model, connect(opts));
  },

  /** A chat model, e.g. `ollama.chat("llama3.2", { maxOutputTokens: 500 })`. */
  chat(model = "llama3.2", opts: OllamaChatOptions = {}): LLM {
    return new OllamaChat(model, connect(opts), opts);
  },
};
