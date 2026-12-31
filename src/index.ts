import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { createChunker } from "./chunker";
import { createFileLoader } from "./loaders/files";
import { RaglineError } from "./errors";
import { estimateTokens, mapWithConcurrency, RateLimiter } from "./guards";
import { matchesFilter, validateFilter } from "./filter";
import { fuseResults } from "./hybrid";
import { buildMessages, buildRewriteMessages } from "./prompt";
import { estimateChat, TraceRecorder } from "./trace";
import type { Prices, QueryTrace } from "./trace";
import type {
  Chunk,
  Chunker,
  DocumentInfo,
  Embedder,
  HistoryMessage,
  LLM,
  Loader,
  LoadedDoc,
  LoadResult,
  MetadataFilter,
  SkippedFile,
  QueryAnswer,
  Reranker,
  SearchResult,
  StreamingAnswer,
  VectorStore,
} from "./types";

export * from "./types";
export { createChunker } from "./chunker";
export type { ChunkerOptions } from "./chunker";
export { createFileLoader } from "./loaders/files";
export type { FileLoaderOptions } from "./loaders/files";
export {
  defaultParsers,
  parseMarkdown,
  parsePdf,
  parseText,
  SkipFileError,
} from "./loaders/parsers";
export { parseCsv, parseTsv } from "./loaders/csv";
export { parseDocx } from "./loaders/docx";
export { parseHtml } from "./loaders/html";
export type { FileParser, ParsedFile } from "./loaders/parsers";
export {
  buildMessages,
  buildRewriteMessages,
  REWRITE_PROMPT,
  SYSTEM_PROMPT,
} from "./prompt";
export { matchesFilter, validateFilter } from "./filter";
export { fuseResults } from "./hybrid";
export { RaglineError, redactSecrets } from "./errors";
export { formatTrace } from "./trace";
export type { Prices, QueryTrace, TraceSource, TraceTimings, TraceTokens } from "./trace";
export type { RaglineErrorCode } from "./errors";

/** The tenant used when `RAGConfig.tenantId` is not set. */
export const DEFAULT_TENANT = "default";

/** Everything `createRAG()` needs. Only `embedder`, `store` and `llm` are required. */
export interface RAGConfig {
  /** Turns text into vectors, e.g. `openAI.embedder("text-embedding-3-small")`. */
  embedder: Embedder;
  /** Where chunks and their vectors live, e.g. `memoryStore()`. */
  store: VectorStore;
  /** Writes the answer from the retrieved chunks, e.g. `openAI.chat("gpt-4o-mini")`. */
  llm: LLM;
  /**
   * Splits documents into chunks before embedding.
   * @default createChunker() // 1000 characters, 150 overlap
   */
  chunker?: Chunker;
  /**
   * Reads a file or folder into documents.
   * @default createFileLoader() // .txt, .md, .pdf, .docx, .html, .csv..., subfolders included
   */
  loader?: Loader;
  /**
   * Scopes every ingest and query to one tenant. Tenants never see each other's
   * data. Apps with a single tenant can leave it out.
   * @default "default"
   */
  tenantId?: string;
  /**
   * How many chunks to retrieve per query. Can be overridden per call.
   * @default 4
   */
  topK?: number;
  /**
   * Drops retrieved chunks scoring below this, from 0 to 1, so unrelated
   * documents are not shown as sources. Can be overridden per call. A good
   * starting point is around 0.7 for OpenAI embeddings; tune it on your data.
   * @default 0 // keep every result
   */
  minScore?: number;
  /**
   * Drops retrieved chunks that score more than this below the best match,
   * from 0 to 1. Unlike `minScore`, it adapts to each question: a clear best
   * match pushes out the loosely related rest. Can be overridden per call.
   * @default 1 // keep every result
   */
  maxScoreGap?: number;
  /**
   * Hybrid search: run a keyword search next to the vector search and merge
   * the results, so exact words such as product codes, names or error codes
   * are found even when their meaning is not distinctive. The store must
   * support it (all built-in stores do). Can be overridden per call.
   * @default false
   */
  hybrid?: boolean;
  /**
   * Re-scores the retrieved chunks with a model that reads the question and
   * each chunk together, then keeps the best `topK`. More accurate than
   * embeddings alone, at the cost of one extra call per query.
   * @example cohereReranker() // from "@faresmekni/ragline/rerank"
   * @example llmReranker(ollama.chat("llama3.2")) // free and local
   */
  reranker?: Reranker;
  /**
   * With a `reranker`: how many chunks to retrieve and hand to it, before
   * keeping the best `topK`. Can be overridden per call.
   * @default 20 // or topK, if larger
   */
  rerankCandidates?: number;
  /**
   * With a `reranker`: drops chunks it scores below this, on its own scale
   * (0 to 1 for the built-in rerankers). Can be overridden per call.
   * @default 0 // keep every result
   */
  minRerankScore?: number;
  /**
   * Maximum number of texts sent in one embedding request.
   * @default 96
   */
  embedBatchSize?: number;
  /**
   * How many embedding requests run at the same time during ingest.
   * @default 4
   */
  embedConcurrency?: number;
  /** Cost and abuse guards. Every limit has a safe default; raise them as needed. */
  limits?: RAGLimits;
  /**
   * Called after every `query()` and `retrieve()`, failed ones included, with
   * what happened: how long each step took, the sources, the tokens used and,
   * with `prices`, the cost. For a stream, it is called when the stream ends.
   * Errors it throws are ignored, so logging can never break a query.
   * @example onTrace: (trace) => console.log(formatTrace(trace))
   */
  onTrace?: (trace: QueryTrace) => void | Promise<void>;
  /**
   * Your providers' prices, so traces include a cost in US dollars.
   * @example { embedding: 0.02, input: 0.15, output: 0.6 } // per million tokens
   */
  prices?: Prices;
}

/**
 * Guards against runaway cost and abuse. A call over a limit fails with a
 * `RaglineError` whose `code` is "LIMIT_EXCEEDED" or "RATE_LIMITED". Use
 * `Infinity` to turn a limit off.
 */
export interface RAGLimits {
  /**
   * Queries allowed per minute, per pipeline. Over the limit, `query()`
   * fails at once instead of calling the providers.
   * @default 600
   */
  maxQueriesPerMinute?: number;
  /**
   * Longest question accepted, in characters.
   * @default 4000
   */
  maxQuestionLength?: number;
  /**
   * Longest raw text accepted by `ingest({ text })`, in characters.
   * @default 10_000_000
   */
  maxTextLength?: number;
  /**
   * Most chunks one `ingest()` call may produce.
   * @default 50_000
   */
  maxChunksPerIngest?: number;
  /**
   * Most tokens one `ingest()` call may send to the embedder (estimated, about
   * 4 characters per token). 10 million tokens cost about $0.20 with
   * text-embedding-3-small. Cached chunks do not count.
   * @default 10_000_000
   */
  maxEmbeddingTokensPerIngest?: number;
  /**
   * Most previous messages of `history` used per query. Older ones are
   * dropped, so a long chat never grows the prompt without bound.
   * @default 10
   */
  maxHistoryMessages?: number;
  /**
   * Most characters of `history` used per query. Older messages are dropped
   * first.
   * @default 20_000
   */
  maxHistoryLength?: number;
}

/** Raw text to ingest, instead of a file or folder path. */
export interface TextInput {
  /** The text content. */
  text: string;
  /**
   * Identifies the document. Ingesting again with the same `docId` replaces it.
   * @default a hash of the text
   */
  docId?: string;
  /** Extra fields stored with every chunk, e.g. `{ url: "https://..." }`. */
  metadata?: Record<string, unknown>;
}

/**
 * A file already in memory, e.g. an upload, an S3 object or an email
 * attachment. It is parsed like a file on disk, by the extension of `filename`.
 */
export interface FileInput {
  /** The file's content, e.g. `new Uint8Array(await file.arrayBuffer())` or a Buffer. */
  bytes: Uint8Array | ArrayBuffer;
  /** The file name, whose extension picks the parser: "handbook.pdf", "faq.md". */
  filename: string;
  /**
   * Identifies the document. Ingesting again with the same `docId` replaces it.
   * @default filename
   */
  docId?: string;
  /** Extra fields stored with every chunk, e.g. `{ uploadedBy: "ana" }`. */
  metadata?: Record<string, unknown>;
}

/**
 * What `ingest()` accepts: a file or folder path, raw text, many texts at
 * once (e.g. records from a database), which are embedded in batches, or a
 * file in memory.
 */
export type IngestSource = string | TextInput | TextInput[] | FileInput;

/** Per-call options for `retrieve()`: every `query()` option but `stream`. */
export type RetrieveOptions = Omit<QueryOptions, "stream">;

/** Per-call options for `query()`. */
export interface QueryOptions {
  /** How many chunks to retrieve for this call. Overrides `RAGConfig.topK`. */
  topK?: number;
  /** Return the answer as a token stream, for chat UIs. @default false */
  stream?: boolean;
  /** Drops chunks scoring below this, from 0 to 1. Overrides `RAGConfig.minScore`. */
  minScore?: number;
  /**
   * Drops chunks scoring more than this below the best match. Overrides
   * `RAGConfig.maxScoreGap`.
   */
  maxScoreGap?: number;
  /** Run a hybrid (keyword and vector) search. Overrides `RAGConfig.hybrid`. */
  hybrid?: boolean;
  /**
   * Only search chunks whose metadata matches every field. A list means "any
   * of these". With `mongoStore`, list the fields in its `filterFields`.
   * @example { category: "tents", inStock: true }
   */
  filter?: MetadataFilter;
  /**
   * The conversation so far, oldest first, for follow-up questions such as
   * "how much does it cost?". The question is rewritten to stand on its own
   * before the search, and the answer sees the conversation.
   */
  history?: HistoryMessage[];
  /**
   * With `history`, rewrite the question into a standalone one before the
   * search. This is one extra, short LLM call. @default true
   */
  rewriteQuestion?: boolean;
  /** Set to false to skip the `RAGConfig.reranker` for this call. @default true */
  rerank?: boolean;
  /** Chunks handed to the reranker. Overrides `RAGConfig.rerankCandidates`. */
  rerankCandidates?: number;
  /** Drops chunks the reranker scores below this. Overrides `RAGConfig.minRerankScore`. */
  minRerankScore?: number;
}

/** What `ingest()` did. */
export interface IngestResult {
  /** Number of documents loaded. */
  documents: number;
  /** Files found but not loaded, with the reason (too large, scanned PDF...). */
  skipped: SkippedFile[];
  /** Number of chunks stored. */
  chunks: number;
  /** Texts sent to the embedder (each paid for). */
  embedded: number;
  /** Chunks that reused an embedding (unchanged since the last ingest, or duplicated). */
  reused: number;
}

/** A RAG pipeline, as returned by `createRAG()`. */
export interface RAG {
  /**
   * Loads, chunks, embeds and stores a file, a folder (subfolders included) or
   * raw text. Ingesting the same document again replaces it, with no duplicates.
   * @example await rag.ingest("./docs");
   * @example await rag.ingest({ text: "Refunds take 5 days.", docId: "faq" });
   * @example await rag.ingest(products.map((p) => ({ docId: `product:${p.sku}`, text: p.description })));
   * @example await rag.ingest({ bytes: await file.arrayBuffer(), filename: file.name });
   */
  ingest(source: IngestSource): Promise<IngestResult>;
  /**
   * Retrieves the most relevant chunks and generates an answer grounded in them.
   * @example const { text, sources } = await rag.query("What is our refund policy?");
   */
  query(question: string, opts?: QueryOptions & { stream?: false }): Promise<QueryAnswer>;
  /**
   * Streams the answer token by token. Sources are available straight away.
   * @example
   * const { textStream, sources } = await rag.query("Summarise the handbook", { stream: true });
   * for await (const token of textStream) process.stdout.write(token);
   */
  query(
    question: string,
    opts: QueryOptions & { stream: true },
  ): Promise<StreamingAnswer>;
  /**
   * Finds the sources for a question without asking the LLM: the same search,
   * filters and reranking as `query()`, for search pages and evaluations.
   * @example const sources = await rag.retrieve("refund policy", { topK: 10 });
   */
  retrieve(question: string, opts?: RetrieveOptions): Promise<SearchResult[]>;
  /**
   * Removes a document and all its chunks, e.g. a discontinued product.
   * Does nothing if it is not stored.
   * @example await rag.deleteDocument("products/TNT-ALP2");
   */
  deleteDocument(docId: string): Promise<void>;
  /**
   * Lists the stored documents, sorted by `docId`, with their chunk counts.
   * @example const docs = await rag.listDocuments();
   */
  listDocuments(): Promise<DocumentInfo[]>;
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** Cache key for an embedding: the same text embedded by the same model. */
function contentHash(embedderId: string, text: string): string {
  return createHash("sha256").update(embedderId).update("\0").update(text).digest("hex");
}

/**
 * Creates a RAG pipeline from an embedder, a vector store and an LLM.
 *
 * @example
 * const rag = createRAG({
 *   embedder: openAI.embedder("text-embedding-3-small"),
 *   store: memoryStore(),
 *   llm: openAI.chat("gpt-4o-mini"),
 * });
 */
export function createRAG(config: RAGConfig): RAG {
  const chunker = config.chunker ?? createChunker();
  const loader = config.loader ?? createFileLoader();
  const defaultTopK = config.topK ?? 4;
  const defaultMinScore = config.minScore ?? 0;
  const defaultMaxGap = config.maxScoreGap ?? 1;
  const defaultHybrid = config.hybrid ?? false;
  const defaultMinRerank = config.minRerankScore ?? 0;

  /** The store's keyword search, or an error explaining that hybrid search is unavailable. */
  function requireKeywordSearch(): NonNullable<VectorStore["keywordSearch"]> {
    const keywordSearch = config.store.keywordSearch?.bind(config.store);
    if (!keywordSearch) {
      throw new Error(
        "This store does not support hybrid search: it has no keywordSearch() method.",
      );
    }
    return keywordSearch;
  }
  const batchSize = config.embedBatchSize ?? 96;
  const concurrency = config.embedConcurrency ?? 4;
  const tenantId = config.tenantId ?? DEFAULT_TENANT;
  const scope = { tenantId };
  const limits = {
    maxQueriesPerMinute: config.limits?.maxQueriesPerMinute ?? 600,
    maxQuestionLength: config.limits?.maxQuestionLength ?? 4000,
    maxTextLength: config.limits?.maxTextLength ?? 10_000_000,
    maxChunksPerIngest: config.limits?.maxChunksPerIngest ?? 50_000,
    maxEmbeddingTokensPerIngest: config.limits?.maxEmbeddingTokensPerIngest ?? 10_000_000,
    maxHistoryMessages: config.limits?.maxHistoryMessages ?? 10,
    maxHistoryLength: config.limits?.maxHistoryLength ?? 20_000,
  };
  const queryLimiter = new RateLimiter(limits.maxQueriesPerMinute);

  if (!tenantId.trim()) throw new Error("tenantId must not be empty.");
  assertPositiveInt("topK", defaultTopK);
  assertScore("minScore", defaultMinScore);
  assertScore("maxScoreGap", defaultMaxGap);
  if (defaultHybrid) requireKeywordSearch();
  if (config.reranker !== undefined && typeof config.reranker?.rerank !== "function") {
    throw new Error("reranker must have a rerank(query, passages) method.");
  }
  if (config.rerankCandidates !== undefined) {
    assertPositiveInt("rerankCandidates", config.rerankCandidates);
  }
  assertFinite("minRerankScore", defaultMinRerank);
  assertPositiveInt("embedBatchSize", batchSize);
  assertPositiveInt("embedConcurrency", concurrency);
  for (const [name, value] of Object.entries(limits)) {
    if (!(value > 0)) throw new Error(`limits.${name} must be positive, got ${value}.`);
  }

  /** Embeds in batches, a few requests at a time, keeping the input order. */
  async function embedBatched(texts: string[]): Promise<number[][]> {
    const batches: string[][] = [];
    for (let i = 0; i < texts.length; i += batchSize) {
      batches.push(texts.slice(i, i + batchSize));
    }
    const results = await mapWithConcurrency(batches, concurrency, async (batch) => {
      const vectors = await config.embedder.embed(batch);
      if (vectors.length !== batch.length) {
        throw new RaglineError(
          "PROVIDER_ERROR",
          `Embedder returned ${vectors.length} vectors for ${batch.length} texts.`,
        );
      }
      return vectors;
    });
    return results.flat();
  }

  /**
   * Gives every chunk an embedding, paying only for text not seen before:
   * stored embeddings are reused through the store's cache, and duplicate
   * chunks in one ingest are embedded once.
   */
  async function embedChunks(chunks: Chunk[]): Promise<{ embedded: number }> {
    const embedderId = config.embedder.id;
    if (embedderId) {
      for (const c of chunks) c.contentHash = contentHash(embedderId, c.text);
    }
    const keyOf = (c: Chunk) => c.contentHash ?? c.text;

    let cached = new Map<string, number[]>();
    if (embedderId && config.store.findEmbeddings && chunks.length > 0) {
      const hashes = [...new Set(chunks.map(keyOf))];
      cached = await config.store.findEmbeddings(hashes, scope);
    }

    const toEmbed = new Map<string, string>();
    for (const c of chunks) {
      if (!cached.has(keyOf(c))) toEmbed.set(keyOf(c), c.text);
    }
    const texts = [...toEmbed.values()];
    const tokens = texts.reduce((sum, t) => sum + estimateTokens(t), 0);
    if (tokens > limits.maxEmbeddingTokensPerIngest) {
      throw new RaglineError(
        "LIMIT_EXCEEDED",
        `This ingest would embed about ${tokens} tokens, over the limit of ` +
          `${limits.maxEmbeddingTokensPerIngest}. Ingest less at once, or raise ` +
          `limits.maxEmbeddingTokensPerIngest.`,
      );
    }

    const vectors = await embedBatched(texts);
    const fresh = new Map([...toEmbed.keys()].map((key, i) => [key, vectors[i]]));
    for (const c of chunks) c.embedding = cached.get(keyOf(c)) ?? fresh.get(keyOf(c));
    return { embedded: texts.length };
  }

  async function resolveDocs(source: IngestSource): Promise<LoadResult> {
    if (typeof source === "string") {
      try {
        await stat(source);
      } catch {
        throw new Error(
          `Path not found: "${source}". To ingest raw text, pass { text: "..." } instead.`,
        );
      }
      return loader.load(source);
    }
    if (!Array.isArray(source) && source && "bytes" in source) {
      return { docs: [await loadFileInput(source)], skipped: [] };
    }
    const inputs = Array.isArray(source) ? source : [source];
    let total = 0;
    const seen = new Set<string>();
    const docs = inputs.map((input): LoadedDoc => {
      if (typeof input?.text !== "string") {
        throw new Error(
          "ingest() expects a path, { text: string }, or an array of them.",
        );
      }
      total += input.text.length;
      const docId = input.docId ?? `text-${hashText(input.text)}`;
      if (seen.has(docId)) {
        throw new Error(`Duplicate docId "${docId}" in one ingest() call.`);
      }
      seen.add(docId);
      return { docId, text: input.text, metadata: input.metadata };
    });
    if (total > limits.maxTextLength) {
      throw new RaglineError(
        "LIMIT_EXCEEDED",
        `Text is ${total} characters, over the limit of ${limits.maxTextLength}.`,
      );
    }
    return { docs, skipped: [] };
  }

  async function loadFileInput(input: FileInput): Promise<LoadedDoc> {
    const { bytes, filename } = input;
    if (!(bytes instanceof Uint8Array || bytes instanceof ArrayBuffer)) {
      throw new Error(
        "ingest({ bytes }) expects a Uint8Array, a Buffer or an ArrayBuffer.",
      );
    }
    if (typeof filename !== "string" || !filename.trim()) {
      throw new Error('ingest({ bytes }) needs a filename, e.g. "handbook.pdf".');
    }
    if (!loader.loadBytes) {
      throw new Error(
        "This loader cannot load files from memory: it has no loadBytes().",
      );
    }
    const doc = await loader.loadBytes(
      bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      filename,
      input.docId ?? filename,
    );
    if (doc.text.length > limits.maxTextLength) {
      throw new RaglineError(
        "LIMIT_EXCEEDED",
        `Text is ${doc.text.length} characters, over the limit of ${limits.maxTextLength}.`,
      );
    }
    return input.metadata
      ? { ...doc, metadata: { ...doc.metadata, ...input.metadata } }
      : doc;
  }

  function checkQuestion(question: string): void {
    if (typeof question !== "string" || !question.trim()) {
      throw new Error("query() needs a non-empty question.");
    }
    if (question.length > limits.maxQuestionLength) {
      throw new RaglineError(
        "LIMIT_EXCEEDED",
        `Question is ${question.length} characters, over the limit of ${limits.maxQuestionLength}.`,
      );
    }
  }

  /** Validates the history and keeps its most recent messages, within the limits. */
  function recentHistory(history: unknown): HistoryMessage[] {
    if (history === undefined) return [];
    if (!Array.isArray(history)) throw new Error("history must be an array of messages.");
    for (const m of history as Partial<HistoryMessage>[]) {
      if (
        (m?.role !== "user" && m?.role !== "assistant") ||
        typeof m.content !== "string"
      ) {
        throw new Error(
          'Each history message must be { role: "user" | "assistant", content: string }.',
        );
      }
    }
    const kept: HistoryMessage[] = [];
    let length = 0;
    for (let i = history.length - 1; i >= 0; i--) {
      const m = history[i] as HistoryMessage;
      if (kept.length >= limits.maxHistoryMessages) break;
      if (length + m.content.length > limits.maxHistoryLength) break;
      length += m.content.length;
      kept.unshift({ role: m.role, content: m.content });
    }
    return kept;
  }

  /** The question to search with: a follow-up rewritten to stand on its own. */
  async function searchQuestion(
    question: string,
    history: HistoryMessage[],
    rewrite: boolean,
    rec: TraceRecorder | undefined,
  ): Promise<string> {
    if (history.length === 0 || !rewrite) return question;
    const messages = buildRewriteMessages(question, history);
    const reply = rec
      ? await rec.time("rewriteMs", async () => {
          const call = rec.call("chat");
          const text = await config.llm.generate(messages, call.options);
          call.done(() =>
            estimateChat(
              messages.map((m) => m.content),
              text,
            ),
          );
          return text;
        })
      : await config.llm.generate(messages);
    const rewritten = reply.trim().replace(/^["']|["']$/g, "");
    // A useless rewrite should not break the query: search with the original.
    return rewritten && rewritten.length <= limits.maxQuestionLength
      ? rewritten
      : question;
  }

  /**
   * Asks the reranker to score each chunk, then keeps the best `topK` that
   * reach `minRerankScore`, best first.
   */
  async function rerank(
    reranker: Reranker,
    question: string,
    found: SearchResult[],
    topK: number,
    minRerankScore: number,
    rec: TraceRecorder | undefined,
  ): Promise<SearchResult[]> {
    if (found.length === 0) return found;
    const passages = found.map((s) => s.text);
    let scores: number[];
    if (rec) {
      rec.rerankCalls++;
      // No estimate: most rerankers are not priced per token.
      const call = rec.call("rerank");
      scores = await rec.time("rerankMs", () =>
        reranker.rerank(question, passages, call.options),
      );
      call.done();
    } else {
      scores = await reranker.rerank(question, passages);
    }
    if (
      !Array.isArray(scores) ||
      scores.length !== found.length ||
      !scores.every((n) => typeof n === "number" && Number.isFinite(n))
    ) {
      throw new RaglineError(
        "PROVIDER_ERROR",
        `Reranker returned ${Array.isArray(scores) ? scores.length : "no"} scores for ` +
          `${found.length} passages; expected one number per passage.`,
      );
    }
    return found
      .map((s, i) => ({ ...s, rerankScore: scores[i] }))
      .filter((s) => s.rerankScore >= minRerankScore)
      .sort((a, b) => b.rerankScore - a.rerankScore)
      .slice(0, topK);
  }

  /** Finds the sources for a question: everything `query()` does before the LLM. */
  async function findSources(
    question: string,
    opts: RetrieveOptions,
    rec: TraceRecorder | undefined,
  ): Promise<{ sources: SearchResult[]; history: HistoryMessage[] }> {
    checkQuestion(question);
    const topK = opts.topK ?? defaultTopK;
    assertPositiveInt("topK", topK);
    const minScore = opts.minScore ?? defaultMinScore;
    assertScore("minScore", minScore);
    const maxGap = opts.maxScoreGap ?? defaultMaxGap;
    assertScore("maxScoreGap", maxGap);
    const filter = opts.filter === undefined ? undefined : validateFilter(opts.filter);
    const hybrid = opts.hybrid ?? defaultHybrid;
    const keywordSearch = hybrid ? requireKeywordSearch() : undefined;
    const history = recentHistory(opts.history);
    const reranker = opts.rerank === false ? undefined : config.reranker;
    const candidates =
      opts.rerankCandidates ?? config.rerankCandidates ?? Math.max(20, topK);
    assertPositiveInt("rerankCandidates", candidates);
    const minRerankScore = opts.minRerankScore ?? defaultMinRerank;
    assertFinite("minRerankScore", minRerankScore);
    if (rec) rec.started = true;
    queryLimiter.take("queries");

    // With a reranker, retrieve more chunks than needed and let it pick the best.
    const fetchK = reranker ? Math.max(candidates, topK) : topK;
    const search = await searchQuestion(
      question,
      history,
      opts.rewriteQuestion ?? true,
      rec,
    );
    if (rec) rec.searchQuestion = search;
    const [queryVector] = await embedQuestion(search, rec);
    const runSearch = async () =>
      keywordSearch
        ? fuseResults(
            ...(await Promise.all([
              config.store.search(queryVector, fetchK, scope, { filter }),
              keywordSearch(search, queryVector, fetchK, scope, { filter }),
            ])),
            fetchK,
          )
        : await config.store.search(queryVector, fetchK, scope, { filter });
    const found = rec ? await rec.time("searchMs", runSearch) : await runSearch();
    // Checked again here, so a store that ignores the filter cannot leak other data.
    // Exact keyword matches are kept even when their meaning scores low.
    const matching = found.filter(
      (s) => matchesFilter(s.metadata, filter) && (s.keywordMatch || s.score >= minScore),
    );
    const best = Math.max(...matching.map((s) => s.score));
    const kept = matching.filter((s) => s.keywordMatch || best - s.score <= maxGap);
    const sources = reranker
      ? await rerank(reranker, search, kept, topK, minRerankScore, rec)
      : kept;
    if (rec) rec.sources = sources;
    return { sources, history };
  }

  async function embedQuestion(
    search: string,
    rec: TraceRecorder | undefined,
  ): Promise<number[][]> {
    if (!rec) return config.embedder.embed([search]);
    return rec.time("embedMs", async () => {
      const call = rec.call("embedding");
      const vectors = await config.embedder.embed([search], call.options);
      call.done(() => ({ inputTokens: estimateTokens(search) }));
      return vectors;
    });
  }

  /** Sends a trace to `onTrace`, ignoring anything it throws. */
  function emit(rec: TraceRecorder, answerLength?: number, error?: unknown): void {
    if (!rec.started || !config.onTrace) return;
    try {
      const result = config.onTrace(rec.finish(config.prices, answerLength, error));
      if (result && typeof result.then === "function") result.then(undefined, () => {});
    } catch {
      // A failing logger must not break the query.
    }
  }

  function recorder(
    kind: "query" | "retrieve",
    question: string,
    stream: boolean,
  ): TraceRecorder | undefined {
    return config.onTrace
      ? new TraceRecorder(kind, tenantId, question, stream)
      : undefined;
  }

  async function query(
    question: string,
    opts: QueryOptions = {},
  ): Promise<QueryAnswer | StreamingAnswer> {
    const rec = recorder("query", question, opts.stream === true);
    if (!rec) {
      const { sources, history } = await findSources(question, opts, undefined);
      const messages = buildMessages(question, sources, history);
      if (opts.stream) {
        return { textStream: config.llm.stream(messages), sources };
      }
      return { text: await config.llm.generate(messages), sources };
    }

    let messages;
    let sources: SearchResult[];
    try {
      const found = await findSources(question, opts, rec);
      sources = found.sources;
      messages = buildMessages(question, sources, found.history);
    } catch (err) {
      emit(rec, undefined, err);
      throw err;
    }
    const prompt = messages.map((m) => m.content);

    if (opts.stream) {
      return { textStream: tracedStream(messages, prompt, rec), sources };
    }
    try {
      const text = await rec.time("answerMs", async () => {
        const call = rec.call("chat");
        const answer = await config.llm.generate(messages, call.options);
        call.done(() => estimateChat(prompt, answer));
        return answer;
      });
      emit(rec, text.length);
      return { text, sources };
    } catch (err) {
      emit(rec, undefined, err);
      throw err;
    }
  }

  /** The LLM's stream, recording the first token, the usage and the end. */
  async function* tracedStream(
    messages: ReturnType<typeof buildMessages>,
    prompt: string[],
    rec: TraceRecorder,
  ): AsyncIterable<string> {
    const call = rec.call("chat");
    const start = rec.elapsed();
    let length = 0;
    let error: unknown;
    try {
      for await (const token of config.llm.stream(messages, call.options)) {
        if (rec.timings.firstTokenMs === undefined)
          rec.timings.firstTokenMs = rec.elapsed();
        length += token.length;
        yield token;
      }
    } catch (err) {
      error = err;
      throw err;
    } finally {
      rec.timings.answerMs = rec.elapsed() - start;
      call.done(() => estimateChat(prompt, length));
      emit(rec, error === undefined ? length : undefined, error);
    }
  }

  return {
    async ingest(source: IngestSource): Promise<IngestResult> {
      const { docs, skipped } = await resolveDocs(source);

      // Each section (e.g. a PDF page) is chunked on its own, so a chunk never
      // spans two pages and carries its section's metadata.
      const perDoc = docs.map((doc) => ({
        doc,
        chunks: (doc.sections ?? [{ text: doc.text }])
          .flatMap((section) =>
            chunker
              .chunk(section.text)
              .map((text) => ({ text, extra: section.metadata })),
          )
          .map(({ text, extra }, i): Chunk => ({
            id: `${doc.docId}#${i}`,
            docId: doc.docId,
            text,
            metadata: { ...doc.metadata, ...extra, chunkIndex: i },
            tenantId,
          })),
      }));

      const all = perDoc.flatMap((d) => d.chunks);
      if (all.length > limits.maxChunksPerIngest) {
        throw new RaglineError(
          "LIMIT_EXCEEDED",
          `This ingest would create ${all.length} chunks, over the limit of ` +
            `${limits.maxChunksPerIngest}. Ingest less at once, or raise limits.maxChunksPerIngest.`,
        );
      }
      // Embed everything first: if the embedder fails, the stored data is untouched.
      const { embedded } = await embedChunks(all);

      // Replace each document as a whole, so a shorter new version leaves no stale chunks.
      for (const { doc, chunks } of perDoc) {
        await config.store.deleteDocument(doc.docId, scope);
        if (chunks.length > 0) await config.store.add(chunks);
      }

      return {
        documents: docs.length,
        chunks: all.length,
        embedded,
        reused: all.length - embedded,
        skipped,
      };
    },

    query: query as RAG["query"],

    async retrieve(
      question: string,
      opts: RetrieveOptions = {},
    ): Promise<SearchResult[]> {
      const rec = recorder("retrieve", question, false);
      try {
        const { sources } = await findSources(question, opts, rec);
        if (rec) emit(rec);
        return sources;
      } catch (err) {
        if (rec) emit(rec, undefined, err);
        throw err;
      }
    },

    async deleteDocument(docId: string): Promise<void> {
      if (typeof docId !== "string" || !docId) {
        throw new Error("deleteDocument() needs a docId.");
      }
      await config.store.deleteDocument(docId, scope);
    },

    async listDocuments(): Promise<DocumentInfo[]> {
      if (!config.store.listDocuments) {
        throw new Error("This store does not support listDocuments().");
      }
      return config.store.listDocuments(scope);
    },
  };
}

function assertScore(name: string, value: number): void {
  if (typeof value !== "number" || !(value >= 0 && value <= 1)) {
    throw new Error(`${name} must be between 0 and 1, got ${value}.`);
  }
}

function assertFinite(name: string, value: number): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${name} must be a number, got ${value}.`);
  }
}

function assertPositiveInt(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer, got ${value}.`);
  }
}
