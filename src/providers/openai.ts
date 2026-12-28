import type { ChatMessage, Embedder, LLM } from "../types";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";

export interface ProviderOptions {
  /** API key. Falls back to process.env.OPENAI_API_KEY. Never logged. */
  apiKey?: string;
  /** Override for OpenAI-compatible gateways (Azure, local proxies, etc.). */
  baseURL?: string;
}

function resolveKey(opts: ProviderOptions): string {
  const key = opts.apiKey ?? process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("OpenAI API key missing. Set OPENAI_API_KEY or pass { apiKey }.");
  }
  return key;
}

/** Read an error body without leaking the Authorization header. */
async function errorText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 500);
  } catch {
    return "<no body>";
  }
}

class OpenAIEmbedder implements Embedder {
  constructor(
    private readonly model: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await fetch(`${this.baseURL}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.model, input: texts }),
    });
    if (!res.ok) {
      throw new Error(
        `OpenAI embeddings request failed: ${res.status} ${await errorText(res)}`,
      );
    }
    const json = (await res.json()) as { data: { embedding: number[] }[] };
    return json.data.map((d) => d.embedding);
  }
}

class OpenAIChat implements LLM {
  constructor(
    private readonly model: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
  ) {}

  async generate(messages: ChatMessage[]): Promise<string> {
    const res = await fetch(`${this.baseURL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.model, messages }),
    });
    if (!res.ok) {
      throw new Error(
        `OpenAI chat request failed: ${res.status} ${await errorText(res)}`,
      );
    }
    const json = (await res.json()) as {
      choices: { message: { content: string } }[];
    };
    return json.choices[0]?.message?.content ?? "";
  }

  async *stream(messages: ChatMessage[]): AsyncIterable<string> {
    const res = await fetch(`${this.baseURL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.model, messages, stream: true }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`OpenAI chat stream failed: ${res.status} ${await errorText(res)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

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
        try {
          const json = JSON.parse(data) as {
            choices: { delta?: { content?: string } }[];
          };
          const delta = json.choices[0]?.delta?.content;
          if (delta) yield delta;
        } catch {
          // Ignore keep-alive and non-JSON lines.
        }
      }
    }
  }
}

/** Factory for OpenAI embedders and chat models. */
export const openAI = {
  embedder(model = "text-embedding-3-small", opts: ProviderOptions = {}): Embedder {
    return new OpenAIEmbedder(model, resolveKey(opts), opts.baseURL ?? DEFAULT_BASE_URL);
  },

  chat(model = "gpt-4o-mini", opts: ProviderOptions = {}): LLM {
    return new OpenAIChat(model, resolveKey(opts), opts.baseURL ?? DEFAULT_BASE_URL);
  },
};
