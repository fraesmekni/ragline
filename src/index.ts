import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { createChunker } from "./chunker";
import { createFileLoader } from "./loaders/files";
import { buildMessages } from "./prompt";
import type {
  Chunk,
  Chunker,
  Embedder,
  LLM,
  Loader,
  LoadedDoc,
  LoadResult,
  SkippedFile,
  QueryAnswer,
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
export type { FileParser, ParsedFile } from "./loaders/parsers";
export { buildMessages, SYSTEM_PROMPT } from "./prompt";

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
   * @default createFileLoader() // .txt, .md, .markdown, .pdf, subfolders included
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
   * Maximum number of texts sent in one embedding request.
   * @default 96
   */
  embedBatchSize?: number;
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

/** What `ingest()` accepts: a file or folder path, or raw text. */
export type IngestSource = string | TextInput;

/** Per-call options for `query()`. */
export interface QueryOptions {
  /** How many chunks to retrieve for this call. Overrides `RAGConfig.topK`. */
  topK?: number;
  /** Return the answer as a token stream, for chat UIs. @default false */
  stream?: boolean;
}

/** What `ingest()` did. */
export interface IngestResult {
  /** Number of documents loaded. */
  documents: number;
  /** Files found but not loaded, with the reason (too large, scanned PDF...). */
  skipped: SkippedFile[];
  /** Number of chunks embedded and stored. */
  chunks: number;
}

/** A RAG pipeline, as returned by `createRAG()`. */
export interface RAG {
  /**
   * Loads, chunks, embeds and stores a file, a folder (subfolders included) or
   * raw text. Ingesting the same document again replaces it, with no duplicates.
   * @example await rag.ingest("./docs");
   * @example await rag.ingest({ text: "Refunds take 5 days.", docId: "faq" });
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
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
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
  const batchSize = config.embedBatchSize ?? 96;
  const tenantId = config.tenantId ?? DEFAULT_TENANT;
  const scope = { tenantId };

  if (!tenantId.trim()) throw new Error("tenantId must not be empty.");
  assertPositiveInt("topK", defaultTopK);
  assertPositiveInt("embedBatchSize", batchSize);

  async function embedBatched(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += batchSize) {
      const vectors = await config.embedder.embed(texts.slice(i, i + batchSize));
      out.push(...vectors);
    }
    if (out.length !== texts.length) {
      throw new Error(
        `Embedder returned ${out.length} vectors for ${texts.length} texts.`,
      );
    }
    return out;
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
    if (typeof source.text !== "string") {
      throw new Error("ingest() expects a path or { text: string }.");
    }
    const doc: LoadedDoc = {
      docId: source.docId ?? `text-${hashText(source.text)}`,
      text: source.text,
      metadata: source.metadata,
    };
    return { docs: [doc], skipped: [] };
  }

  async function retrieve(question: string, topK: number): Promise<SearchResult[]> {
    if (!question.trim()) throw new Error("query() needs a non-empty question.");
    assertPositiveInt("topK", topK);
    const [queryVector] = await config.embedder.embed([question]);
    return config.store.search(queryVector, topK, scope);
  }

  async function query(
    question: string,
    opts: QueryOptions = {},
  ): Promise<QueryAnswer | StreamingAnswer> {
    const sources = await retrieve(question, opts.topK ?? defaultTopK);
    const messages = buildMessages(question, sources);
    if (opts.stream) {
      return { textStream: config.llm.stream(messages), sources };
    }
    return { text: await config.llm.generate(messages), sources };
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
      // Embed everything first: if the embedder fails, the stored data is untouched.
      const vectors = await embedBatched(all.map((c) => c.text));
      all.forEach((c, i) => {
        c.embedding = vectors[i];
      });

      // Replace each document as a whole, so a shorter new version leaves no stale chunks.
      for (const { doc, chunks } of perDoc) {
        await config.store.deleteDocument(doc.docId, scope);
        if (chunks.length > 0) await config.store.add(chunks);
      }

      return { documents: docs.length, chunks: all.length, skipped };
    },

    query: query as RAG["query"],
  };
}

function assertPositiveInt(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer, got ${value}.`);
  }
}
