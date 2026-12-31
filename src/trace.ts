import { estimateTokens } from "./guards";
import type { CallOptions, SearchResult, Usage } from "./types";

/**
 * Prices used to compute `QueryTrace.cost`, in US dollars per million tokens
 * (or per call, for `rerank`). Copy them from your provider's pricing page.
 * @example { embedding: 0.02, input: 0.15, output: 0.6 } // text-embedding-3-small + gpt-4o-mini
 */
export interface Prices {
  /** Per million embedding tokens. */
  embedding?: number;
  /**
   * Per million tokens the chat model reads. Also used for the tokens an
   * `llmReranker` reads, which usually runs on the same model.
   */
  input?: number;
  /** Per million tokens the chat model writes. Also used for `llmReranker`. */
  output?: number;
  /** Per reranker call, e.g. 0.002 for Cohere (search units). */
  rerank?: number;
}

/** One source of a traced query: where it came from and how it scored, without its text. */
export interface TraceSource {
  id: string;
  docId: string;
  /** Similarity to the question, from 0 to 1. */
  score: number;
  /** Found by the keyword search of a hybrid query. */
  keywordMatch?: boolean;
  /** The reranker's score, when a reranker ran. */
  rerankScore?: number;
}

/** How long each step took, in milliseconds. Steps that did not run are left out. */
export interface TraceTimings {
  /** Rewriting a follow-up question to stand on its own (an LLM call). */
  rewriteMs?: number;
  /** Embedding the question. */
  embedMs?: number;
  /** The vector search, and the keyword search with hybrid search. */
  searchMs?: number;
  /** The reranker. */
  rerankMs?: number;
  /** Writing the answer. For a stream, until its last token. */
  answerMs?: number;
  /** From the start of the query to the first token of a streamed answer. */
  firstTokenMs?: number;
}

/** Tokens a query used, across all its model calls. */
export interface TraceTokens {
  /** Tokens embedded: the search question. */
  embedding: number;
  /** Tokens the chat model read: the rewrite and answer prompts. */
  input: number;
  /** Tokens the chat model wrote. */
  output: number;
  /** Tokens an `llmReranker` read. 0 for other rerankers. */
  rerankInput: number;
  /** Tokens an `llmReranker` wrote. */
  rerankOutput: number;
  /**
   * True when a provider did not report its usage, so some counts are
   * estimates (about 4 characters per token). The built-in providers report it.
   */
  estimated: boolean;
}

/** What happened during one `query()` or `retrieve()` call, sent to `RAGConfig.onTrace`. */
export interface QueryTrace {
  /** Which method ran. */
  kind: "query" | "retrieve";
  /** The tenant the call was scoped to. */
  tenantId: string;
  /** The question as asked. It is user input: treat logs that contain it as private. */
  question: string;
  /** The question used for the search: different when a follow-up was rewritten. */
  searchQuestion?: string;
  /** Whether the answer was streamed. */
  stream: boolean;
  /** When the call started. */
  startedAt: Date;
  /** How long the whole call took, in milliseconds. For a stream, until its last token. */
  totalMs: number;
  timings: TraceTimings;
  /** The sources found, most relevant first, without their text. */
  sources: TraceSource[];
  tokens: TraceTokens;
  /** Reranker calls made: 0 or 1. */
  rerankCalls: number;
  /** Cost in US dollars, when `RAGConfig.prices` is set. */
  cost?: number;
  /** Length of the answer in characters. Not set by `retrieve()` or a failed call. */
  answerLength?: number;
  /** Set when the call failed: the error's message, and its code for a `RaglineError`. */
  error?: { message: string; code?: string };
}

type TokenKind = "embedding" | "chat" | "rerank";

function validCount(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}

/** Collects the timings, sources and tokens of one call. Internal. */
export class TraceRecorder {
  readonly startedAt = new Date();
  private readonly start = performance.now();
  readonly timings: TraceTimings = {};
  readonly tokens: TraceTokens = {
    embedding: 0,
    input: 0,
    output: 0,
    rerankInput: 0,
    rerankOutput: 0,
    estimated: false,
  };
  sources: SearchResult[] = [];
  searchQuestion?: string;
  rerankCalls = 0;
  /** Set once the call passed validation: only then is a trace sent. */
  started = false;

  constructor(
    readonly kind: "query" | "retrieve",
    readonly tenantId: string,
    readonly question: string,
    readonly stream: boolean,
  ) {}

  elapsed(): number {
    return Math.round(performance.now() - this.start);
  }

  /** Runs one step and records how long it took. */
  async time<T>(step: keyof TraceTimings, fn: () => Promise<T>): Promise<T> {
    const t = performance.now();
    try {
      return await fn();
    } finally {
      this.timings[step] = (this.timings[step] ?? 0) + Math.round(performance.now() - t);
    }
  }

  /**
   * Starts one model call: pass `options` to the provider, then call `done`
   * with an estimate, used when the provider did not report its usage.
   */
  call(kind: TokenKind): { options: CallOptions; done(estimate?: () => Usage): void } {
    let reported: Usage | undefined;
    return {
      options: {
        onUsage: (usage) => {
          if (!validCount(usage?.inputTokens)) return;
          reported = {
            inputTokens: (reported?.inputTokens ?? 0) + usage.inputTokens,
            outputTokens:
              (reported?.outputTokens ?? 0) +
              (validCount(usage.outputTokens) ? usage.outputTokens : 0),
          };
        },
      },
      done: (estimate) => {
        let usage = reported;
        if (!usage && estimate) {
          usage = estimate();
          this.tokens.estimated = true;
        }
        if (usage) this.add(kind, usage);
      },
    };
  }

  private add(kind: TokenKind, usage: Usage): void {
    const output = usage.outputTokens ?? 0;
    if (kind === "embedding") {
      this.tokens.embedding += usage.inputTokens;
    } else if (kind === "chat") {
      this.tokens.input += usage.inputTokens;
      this.tokens.output += output;
    } else {
      this.tokens.rerankInput += usage.inputTokens;
      this.tokens.rerankOutput += output;
    }
  }

  /** Builds the trace sent to `onTrace`. */
  finish(prices: Prices | undefined, answerLength?: number, error?: unknown): QueryTrace {
    const trace: QueryTrace = {
      kind: this.kind,
      tenantId: this.tenantId,
      question: this.question,
      ...(this.searchQuestion !== undefined && this.searchQuestion !== this.question
        ? { searchQuestion: this.searchQuestion }
        : {}),
      stream: this.stream,
      startedAt: this.startedAt,
      totalMs: this.elapsed(),
      timings: { ...this.timings },
      sources: this.sources.map((s) => ({
        id: s.id,
        docId: s.docId,
        score: s.score,
        ...(s.keywordMatch ? { keywordMatch: true } : {}),
        ...(s.rerankScore !== undefined ? { rerankScore: s.rerankScore } : {}),
      })),
      tokens: { ...this.tokens },
      rerankCalls: this.rerankCalls,
    };
    if (prices) trace.cost = traceCost(trace, prices);
    if (error !== undefined) {
      const code = (error as { code?: unknown } | null)?.code;
      trace.error = {
        message: error instanceof Error ? error.message : String(error),
        ...(typeof code === "string" ? { code } : {}),
      };
    } else if (answerLength !== undefined) {
      trace.answerLength = answerLength;
    }
    return trace;
  }
}

/** An estimate for a chat call: about 4 characters per token. */
export function estimateChat(prompt: string[], answer: string | number): Usage {
  return {
    inputTokens: prompt.reduce((sum, t) => sum + estimateTokens(t), 0),
    outputTokens:
      typeof answer === "number" ? Math.ceil(answer / 4) : estimateTokens(answer),
  };
}

function traceCost(trace: QueryTrace, prices: Prices): number {
  const t = trace.tokens;
  const perToken = (price: number | undefined, tokens: number) =>
    ((price ?? 0) * tokens) / 1_000_000;
  return (
    perToken(prices.embedding, t.embedding) +
    perToken(prices.input, t.input + t.rerankInput) +
    perToken(prices.output, t.output + t.rerankOutput) +
    (prices.rerank ?? 0) * trace.rerankCalls
  );
}

function seconds(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
}

/**
 * Turns a trace into one readable line, for logs.
 * @example
 * createRAG({ ..., onTrace: (trace) => console.log(formatTrace(trace)) });
 * // query "What is the refund policy?" 1.24 s (embed 81 ms, search 12 ms, answer 1.14 s) · 4 sources · 1,530 tokens · $0.00031
 */
export function formatTrace(trace: QueryTrace): string {
  const q = trace.question.replace(/\s+/g, " ").trim();
  const question = q.length > 60 ? `${q.slice(0, 57)}...` : q;
  const steps: [keyof TraceTimings, string][] = [
    ["rewriteMs", "rewrite"],
    ["embedMs", "embed"],
    ["searchMs", "search"],
    ["rerankMs", "rerank"],
    ["answerMs", "answer"],
    ["firstTokenMs", "first token"],
  ];
  const timings = steps
    .filter(([key]) => trace.timings[key] !== undefined)
    .map(([key, label]) => `${label} ${seconds(trace.timings[key] as number)}`)
    .join(", ");
  const t = trace.tokens;
  const tokens = t.embedding + t.input + t.output + t.rerankInput + t.rerankOutput;
  const parts = [
    `${trace.kind} ${JSON.stringify(question)} ${seconds(trace.totalMs)}` +
      (timings ? ` (${timings})` : ""),
    `${trace.sources.length} source${trace.sources.length === 1 ? "" : "s"}`,
    `${t.estimated ? "~" : ""}${tokens.toLocaleString("en-US")} tokens`,
  ];
  if (trace.cost !== undefined) parts.push(`$${formatCost(trace.cost)}`);
  if (trace.error) {
    parts.push(
      `failed${trace.error.code ? ` (${trace.error.code})` : ""}: ${trace.error.message}`,
    );
  }
  return parts.join(" · ");
}

/** Enough digits to see a fraction of a cent. */
function formatCost(cost: number): string {
  if (cost === 0) return "0";
  if (cost < 0.000001) return "<0.000001";
  if (cost >= 0.01) return cost.toFixed(4);
  return cost.toPrecision(2);
}
