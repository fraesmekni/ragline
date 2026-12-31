# Ragline

[![CI](https://github.com/fraesmekni/ragline/actions/workflows/ci.yml/badge.svg)](https://github.com/fraesmekni/ragline/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40faresmekni%2Fragline.svg)](https://www.npmjs.com/package/@faresmekni/ragline)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-guides%20and%20API-4f46e5.svg)](https://fraesmekni.github.io/ragline/)

**Chat with your own data in about 10 lines of TypeScript.** RAG for Node.js, with MongoDB Atlas Vector Search and Postgres (pgvector) built in. Use OpenAI, any Vercel AI SDK model (Claude, Gemini, Mistral...), or free local models with Ollama and no API key. Hybrid search finds exact words like product codes too, and reranking puts the best source first. No Python, no framework, zero runtime dependencies.

<!-- Demo GIF goes here once recorded: ![Ragline demo](docs/demo.gif) -->

```ts
import { createRAG } from "@faresmekni/ragline";
import { openAI } from "@faresmekni/ragline/openai";
import { mongoStore } from "@faresmekni/ragline/mongodb";

const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store: mongoStore({ uri: process.env.MONGODB_URI, collection: "knowledge" }),
  llm: openAI.chat("gpt-4o-mini"),
});

// Add your data once
await rag.ingest("./docs");

// Ask questions against it
const answer = await rag.query("What is our refund policy?");
console.log(answer.text); // the generated answer
console.log(answer.sources); // the chunks it used, for citations
```

That's it. Ragline creates the Atlas Vector Search index for you, reads PDF, Word, HTML, CSV and Markdown files (with page numbers for citations), streams answers, and keeps costs in check by default.

## Start with a full app

```bash
npx create-ragline-app@latest
```

One command creates a Next.js chat app: streamed answers with clickable citations, drag-and-drop upload of PDF, Word, HTML, CSV, Markdown and text files, hybrid search, light and dark themes. Pick OpenAI, Claude, Gemini or free local models, and PostgreSQL, MongoDB Atlas or in memory. Add `--auth` for login: each user gets private documents and a chat history saved in your database. See [create-ragline-app](packages/create-ragline-app).

![A Ragline app answering from uploaded documents, with numbered sources](docs/create-ragline-app/light.png)

Prefer Express? See [chat with your MongoDB data](examples/chat-with-mongodb).

## Install

```bash
npm install @faresmekni/ragline
npm install mongodb   # for the MongoDB store
npm install pg        # or, for the Postgres store
npm install unpdf     # for PDF files
```

Requires Node 20+. Works with ESM (`import`) and CommonJS (`require`). To use OpenAI, set `OPENAI_API_KEY` in your environment.

No database yet? Use the in-memory store to try things out: `import { memoryStore } from "@faresmekni/ragline/memory"`.

No API key? Use free local models with [Ollama](#local-models-with-ollama). Using another provider? Ragline accepts any [Vercel AI SDK](#any-model-with-the-vercel-ai-sdk) model.

## Why Ragline

Most RAG tooling is Python-first, and the JavaScript options are large frameworks. Ragline does one job, retrieval-augmented generation, with a small API and production defaults:

- **Your database, not a new one.** MongoDB Atlas and PostgreSQL (pgvector, including Supabase and Neon) are built in, so your app adds RAG without a second database. The vector index is created automatically, which is usually the step where people get stuck.
- **Free and private when you want it.** Run on local models with [Ollama](#local-models-with-ollama): no API key, and your documents never leave your machine. Switching to OpenAI, or to [any AI SDK model](#any-model-with-the-vercel-ai-sdk) such as Claude or Gemini, is two lines.
- **Built for real chats.** [Follow-up questions](#follow-up-questions), [hybrid search](#hybrid-search) for exact words such as product codes, [reranking](#reranking) that puts the best source first, [metadata filters](#filtering-by-metadata) and [relevance thresholds](#relevance-threshold) that hide weak sources.
- **Measure, don't guess.** [Evaluations](#evaluations) score the search and the answers on your own test questions, so you can see whether a setting helps.
- **Chat with data you already have.** `rag.ingest(records)` turns documents from any collection into searchable knowledge, embedded in batches.
- **Safe by default.** Tenant isolation enforced in the store, retrieved text kept out of the system prompt, cost and rate limits on every pipeline, secrets masked in errors.
- **Cheap to run.** Embeddings are cached, so re-ingesting unchanged documents costs nothing.
- **Small.** The core is about 40 KB built, with no runtime dependencies. Providers, stores, rerankers and evaluations are separate imports, so you only load what you use.

### Why not LangChain.js?

LangChain.js is a good choice when you need its breadth: agents, chains, and hundreds of integrations. Ragline is for when you want RAG and nothing else:

|                        | Ragline                         | A general framework                                       |
| ---------------------- | ------------------------------- | --------------------------------------------------------- |
| Scope                  | RAG only                        | Agents, chains, tools, RAG, and more                      |
| Setup                  | One function, `createRAG()`     | Compose loaders, splitters, stores, retrievers and chains |
| Vector index           | Created and checked for you     | Usually created by hand                                   |
| Multi-tenant isolation | Built in, enforced in the store | Up to you                                                 |
| Cost and rate limits   | On by default                   | Up to you                                                 |
| Install size           | ~50 KB, no runtime dependencies | Many packages                                             |

If you outgrow Ragline, every part is a plain interface (`Embedder`, `VectorStore`, `LLM`, `Loader`), so swapping in your own implementation is a few lines.

## Concepts

Ragline is two pipelines sharing one swappable core:

- **Ingest** (once): `documents → chunker → embedder → vector store`
- **Query** (per request): `question → embedder → retrieve → rerank (optional) → LLM → answer`

Every stage is an interface with a default, so you can swap any part.

| Stage    | Default                        | Swap in                     |
| -------- | ------------------------------ | --------------------------- |
| Loader   | PDF, Word, HTML, CSV, Markdown | your own parser or `Loader` |
| Chunker  | paragraph-aware (1000/150)     | your own `Chunker`          |
| Embedder | `openAI.embedder()`            | any `Embedder`              |
| Store    | `memoryStore()`                | `mongoStore()`              |
| LLM      | `openAI.chat()`                | any `LLM`                   |
| Reranker | none                           | any `Reranker`              |

## Files: PDF, Word, HTML, CSV, Markdown and text

`rag.ingest("./docs")` reads these files, subfolders included. Hidden folders and `node_modules` are skipped.

| Type                          | What you get                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF (`.pdf`)                  | Every chunk keeps its page number (`metadata.page`), and the LLM sees it, so answers can cite "handbook.pdf, page 4". Needs one extra package: `npm install unpdf`. |
| Word (`.docx`)                | Headings, lists and tables keep their structure (`#`, `-`, `\| a \| b \|`), in any Office language. The title comes from the document properties.                   |
| HTML (`.html`, `.htm`)        | Saved web pages and exported docs, as Markdown-like text. Scripts, styles, navigation and footers are left out, and only `<main>` is read when there is one.        |
| CSV (`.csv`, `.tsv`)          | One section per row, as `Column: value` lines, so every chunk says what its values are. Answers can cite the row (`metadata.row`). `,` `;` and tabs are detected.   |
| Markdown (`.md`, `.markdown`) | Front matter (`title:`, `tags:`) becomes metadata.                                                                                                                  |
| Text (`.txt`)                 | As is.                                                                                                                                                              |

Word, HTML and CSV need no extra package. Files from older software, such as Excel CSV exports in Windows-1252, are read correctly.

**Files that can't be used are reported, not silently dropped**: scanned PDFs with no text layer, old binary `.doc` files renamed to `.docx`, broken files, and files over 20 MB.

```ts
const result = await rag.ingest("./docs");
// { documents: 42, chunks: 380, skipped: [{ docId: "docs/scan.pdf", reason: "no extractable text (scanned PDF? OCR is not supported)" }] }
```

Files that are not on disk, such as uploads, S3 objects or email attachments, are ingested from memory. The extension of `filename` picks the parser, and PDFs keep their page numbers:

```ts
// e.g. in a route handler that receives a form upload
const file = form.get("file") as File;
await rag.ingest({ bytes: await file.arrayBuffer(), filename: file.name });
```

Need another format? Add a parser:

```ts
import { createRAG, createFileLoader } from "@faresmekni/ragline";

const rag = createRAG({
  // ...embedder, store, llm
  loader: createFileLoader({
    parsers: {
      ".rtf": async (bytes) => ({ text: rtfToText(new TextDecoder().decode(bytes)) }),
    },
  }),
});
```

## MongoDB Atlas

Keep your vectors next to the rest of your data. Ragline creates the collection and the Atlas Vector Search index for you on first use, and waits until the index is ready. No clicking around in the Atlas UI.

```bash
npm install mongodb
```

```ts
import { mongoStore } from "@faresmekni/ragline/mongodb";

const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store: mongoStore({ uri: process.env.MONGODB_URI, collection: "knowledge" }),
  llm: openAI.chat("gpt-4o-mini"),
});
```

Already have a `MongoClient` in your app? Pass it instead: `mongoStore({ client, db: "app", collection: "knowledge" })`.

Each chunk is one document:

```json
{
  "chunkId": "docs/handbook.md#4",
  "docId": "docs/handbook.md",
  "text": "Refunds are processed within 5 days...",
  "embedding": [0.013, -0.021, ...],
  "metadata": { "source": "docs/handbook.md", "chunkIndex": 4 },
  "tenantId": "default",
  "createdAt": "2026-12-28T00:00:00Z",
  "updatedAt": "2026-12-28T00:00:00Z"
}
```

If your app's database user may not create indexes, set `autoCreateIndex: false` and run `await store.ensureIndex(1536)` once from a setup script with an admin user. To create the index by hand instead, `vectorIndexDefinition(1536)` gives you the exact JSON for the Atlas UI.

Atlas only accepts connections from IP addresses in your project's **Network Access** list. Add your own IP, not `0.0.0.0/0`.

## PostgreSQL (pgvector)

Use the Postgres you already have: Supabase, Neon, AWS RDS, or your own server. Ragline enables the pgvector extension, creates the table and an HNSW index on first use.

```bash
npm install pg
```

```ts
import { postgresStore } from "@faresmekni/ragline/postgres";

const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store: postgresStore({ connectionString: process.env.DATABASE_URL }),
  llm: openAI.chat("gpt-4o-mini"),
});
```

Already have a `pg.Pool`? Pass it instead: `postgresStore({ pool })`. Options: `table` (default `ragline_chunks`), `schema` (default `public`), `similarity` (`cosine`, `dotProduct` or `euclidean`) and `ssl`, passed to `pg`.

Each chunk is one row, with the tenant and chunk id as primary key and `metadata` as `jsonb`. Metadata filters work on any field, with no setup: they use a GIN index. Scores use the same 0 to 1 scale as Atlas, so one `minScore` works with both stores.

If your app's database user may not create tables, set `autoCreate: false` and run `await store.ensureTable(1536)` once from a setup script. `tableDefinitionSql(1536)` gives you the exact SQL to run yourself.

On **Supabase**, copy the **Session pooler** connection string (Connect > Connection string): the direct connection needs IPv6, which many networks lack. Embeddings over 2,000 dimensions are searched without an HNSW index, which is exact but slower on large tables.

## Raw text

Not everything lives in files. Pass text directly, with an id so you can update it later:

```ts
await rag.ingest({
  text: faqText,
  docId: "faq",
  metadata: { url: "https://example.com/faq" },
});
```

Ingesting the same `docId` (or the same file) again replaces it. No duplicates.

## Streaming

Pass `stream: true` to get tokens as they arrive. The sources are ready before the first token, so a chat UI can show citations straight away.

```ts
const { textStream, sources } = await rag.query("Summarise the handbook", {
  stream: true,
});
for await (const token of textStream) {
  process.stdout.write(token);
}
```

## Local models with Ollama

Run everything on your own machine: free, private, and no API key. Install [Ollama](https://ollama.com/download), pull the models, and swap the providers:

```bash
ollama pull nomic-embed-text
ollama pull llama3.2
```

```ts
import { ollama } from "@faresmekni/ragline/ollama";

const rag = createRAG({
  embedder: ollama.embedder("nomic-embed-text"),
  store: memoryStore(), // or mongoStore(...)
  llm: ollama.chat("llama3.2"),
});
```

Ollama runs at `http://localhost:11434` by default; set `OLLAMA_HOST` or pass `{ host }` for another machine. If Ollama is not running, or a model has not been pulled, the error says what to run. Pass `contextLength` to `ollama.chat()` if you retrieve many chunks or keep long conversations: Ollama cuts prompts that do not fit.

If the model crashes on the GPU (a common graphics driver problem on Windows), Ragline retries on the CPU and stays there, with a one-line warning: slower, but it keeps working. Pass `{ gpu: false }` to always use the CPU, or `{ cpuFallback: false }` to get the error instead. When ingesting on a laptop, `embedBatchSize: 8` and `embedConcurrency: 1` in `createRAG()` keep the load light.

Each embedding model makes vectors of its own size, so use one collection per embedding model.

## Any model with the Vercel AI SDK

Already using the [Vercel AI SDK](https://ai-sdk.dev)? Pass its models straight to Ragline: Anthropic, Google, Mistral, Amazon Bedrock, Azure, Groq, and every other AI SDK provider.

```bash
npm install ai @ai-sdk/openai @ai-sdk/anthropic
```

```ts
import { openai } from "@ai-sdk/openai";
import { anthropic } from "@ai-sdk/anthropic";
import { aiSdk } from "@faresmekni/ragline/ai-sdk";

const rag = createRAG({
  embedder: aiSdk.embedder(openai.embedding("text-embedding-3-small")),
  store: mongoStore({ uri: process.env.MONGODB_URI, collection: "knowledge" }),
  llm: aiSdk.chat(anthropic("claude-sonnet-5-6")),
});
```

Each provider reads its own API key from the environment, as usual with the AI SDK. `aiSdk.chat()` takes `maxOutputTokens` (default 1024), `temperature`, `maxRetries`, `headers` and `providerOptions`; `aiSdk.embedder()` takes `dimensions`. Works with AI SDK 5, 6 and 7.

## Follow-up questions

Pass the conversation so far as `history`, so questions like "how much is it?" work. Ragline rewrites the follow-up into a standalone question before searching (one short extra LLM call), and the answer sees the conversation.

```ts
import type { HistoryMessage } from "@faresmekni/ragline";

const history: HistoryMessage[] = [
  { role: "user", content: "Do you sell a tent for winter camping?" },
  { role: "assistant", content: "Yes, the Alpine 2 Tent [1]." },
];
const answer = await rag.query("How much is it?", { history });
```

Only the last 10 messages (and 20,000 characters) are used, so a long chat never grows the prompt without bound. Change it with `limits.maxHistoryMessages` and `limits.maxHistoryLength`.

## Filtering by metadata

Search only the chunks whose metadata matches, e.g. one category, in-stock products, or one user's files. A list means "any of these".

```ts
await rag.query("Which tent is best for snow?", {
  filter: { category: "tents", inStock: true },
});
await rag.query("What's on sale?", { filter: { category: ["tents", "boots"] } });
```

With MongoDB, declare the fields you filter on, so they are added to the vector index (Ragline updates an existing index for you):

```ts
mongoStore({ uri, collection: "knowledge", filterFields: ["category", "inStock"] });
```

The filter runs inside the vector search, so it stays fast. Filters can only match fields inside `metadata`, never the tenant.

## Relevance threshold

Every source has a `score` from 0 to 1. Set `minScore` to drop sources that are only loosely related, so users don't see irrelevant citations:

```ts
const rag = createRAG({ embedder, store, llm, minScore: 0.7 }); // or per query: { minScore: 0.7 }
```

With OpenAI embeddings, scores for text on the same topic tend to sit close together (often 0.6 to 0.9), so a fixed threshold alone is coarse. Add `maxScoreGap` to also drop sources far below the best match. It adapts to each question:

```ts
const rag = createRAG({ embedder, store, llm, minScore: 0.72, maxScoreGap: 0.08 });
```

Look at the scores on your own data to choose the values (the demo has a `pnpm scores "question"` script for this). If nothing passes, the model answers that it doesn't know.

## Hybrid search

Vector search finds text with the same meaning, but it can miss exact words: product codes, names, error codes. Hybrid search runs a keyword search next to it and merges both result lists:

```ts
const rag = createRAG({ embedder, store, llm, hybrid: true });

await rag.query("Is TNT-TRL3 waterproof?"); // the TNT-TRL3 page comes first
await rag.query("Which tent is warmest?", { hybrid: false }); // or per call
```

The keyword search returns chunks that contain **every** word of the question (ignoring words such as "the" and plurals), so it is precise: it shines on codes and names, and stays out of the way for long natural questions, where vector search does the work. Results are merged with Reciprocal Rank Fusion. Every source keeps its 0 to 1 vector `score`; the ones found by the keyword search are marked `keywordMatch: true` and are kept even below `minScore`, because they match exactly.

Each built-in store uses its own full-text search, with no extra setup:

| Store    | Keyword search                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Postgres | Built-in full-text search, with a GIN index created for you. Set the language with `textSearchLanguage` (default `"english"`).             |
| MongoDB  | Atlas Search. Ragline creates a search index on the first hybrid query. Set the language with `textAnalyzer` (default `"lucene.english"`). |
| Memory   | A simple tokenizer, for tests and demos.                                                                                                   |

On a free Atlas cluster (M0), you can have 3 search indexes in total, and each collection uses 2 with hybrid search (vector and text). With `autoCreateIndex: false`, run `await store.ensureSearchIndex()` once from your setup script, next to `ensureIndex()`.

## Reranking

Embeddings compare the question and each chunk separately, so the best chunk is often found but not ranked first. A reranker reads the question and each chunk **together** and scores how well the chunk answers it. Ragline retrieves 20 candidates, lets the reranker score them, and keeps the best `topK`:

```ts
import { cohereReranker } from "@faresmekni/ragline/rerank";

const rag = createRAG({ embedder, store, llm, reranker: cohereReranker() });

const { sources } = await rag.query("Can I get my money back?");
sources[0].rerankScore; // how well it answers, from 0 to 1, e.g. 0.97
```

| Reranker           | Needs                                 | Default model        |
| ------------------ | ------------------------------------- | -------------------- |
| `cohereReranker()` | `COHERE_API_KEY`                      | `rerank-v4.0-pro`    |
| `jinaReranker()`   | `JINA_API_KEY`                        | `jina-reranker-v3.5` |
| `voyageReranker()` | `VOYAGE_API_KEY`                      | `rerank-2.5`         |
| `llmReranker(llm)` | any chat model, e.g. Ollama: **free** | your model           |

Pick another model with `{ model: "..." }`. `llmReranker` asks your chat model to score each chunk, in short calls that run in parallel, so it works fully locally:

```ts
import { ollama } from "@faresmekni/ragline/ollama";
import { llmReranker } from "@faresmekni/ragline/rerank";

const rag = createRAG({
  embedder: ollama.embedder("nomic-embed-text"),
  store,
  llm: ollama.chat("llama3.2"),
  reranker: llmReranker(ollama.chat("llama3.2", { temperature: 0 })),
  rerankCandidates: 10, // chunks to score (default 20)
  minRerankScore: 0.5, // drop chunks that don't answer the question
});

await rag.query("What's the warranty?", { rerank: false }); // skip it for one call
```

Sources are then sorted by `rerankScore`, and `minRerankScore` drops the ones that don't answer the question, even when their meaning is close. It works with hybrid search and metadata filters, and `minScore` and `maxScoreGap` still apply to the candidates first. Reranking costs one extra request per question (one per candidate with `llmReranker`); to plug in another service, implement `Reranker`: `rerank(query, passages)` returns one score per passage.

## Evaluations

Is hybrid search worth it on your data? Does reranking help? Is `minScore` too strict? Write a few test questions with what a good result looks like, and measure instead of guessing:

```ts
import { evaluate, formatReport } from "@faresmekni/ragline/eval";

const cases = [
  {
    question: "How much is the TNT-TRL3?",
    expectedDocs: ["tents.md"],
    mustInclude: ["$289"],
  },
  {
    question: "When is shipping free?",
    expectedDocs: ["shipping.md"],
    mustInclude: ["$75"],
  },
  {
    question: "Can I return a used stove?",
    expectedAnswer: "Only within 30 days, as a warranty claim.",
  },
];

console.log(formatReport(await evaluate(rag, cases)));
```

```text
Evaluation: 3 questions

  Right document found        100%
  Ranked first (MRR)          0.75
  Expected documents found    100%
  Answers with must-include   50%
  Average time                1.4 s

Needs a look (1):
  - "When is shipping free?": answer misses "$75"
```

| Check            | Measures                                                                                          | Costs                   |
| ---------------- | ------------------------------------------------------------------------------------------------- | ----------------------- |
| `expectedDocs`   | the search: was one of these documents found, and how high (`"tents.md"` matches `docs/tents.md`) | nothing extra           |
| `mustInclude`    | the answer contains these words or numbers, ignoring case                                         | nothing extra           |
| `expectedAnswer` | with a `judge`: is the answer correct compared with this one                                      | one judge call          |
| `judge`          | is every answer supported by its sources (`groundedness`), from 0 to 1                            | one judge call per case |

Only testing the search? `{ retrievalOnly: true }` skips the answers: no LLM calls, nearly free. To compare setups, run the same cases on each and put them side by side:

```ts
import { evaluate, formatComparison } from "@faresmekni/ragline/eval";

console.log(
  formatComparison({
    vector: await evaluate(rag, cases, { retrievalOnly: true, query: { hybrid: false } }),
    hybrid: await evaluate(rag, cases, { retrievalOnly: true, query: { hybrid: true } }),
  }),
);
```

```text
                           vector   hybrid
Right document found       75%      100%
Ranked first (MRR)         0.63     0.88
Expected documents found   75%      100%
Average time               0.1 s    0.1 s
```

Use a strong model as the `judge`, such as `openAI.chat("gpt-4o")`: small local models grade too generously. A question that fails (a provider error, a limit) is reported and the others go on. `evaluate()` returns every result, so you can also check it in CI, e.g. fail the build when `report.summary.hitRate` drops below 0.9.

The search alone is also available as `rag.retrieve(question)`: the same search, filters and reranking as `query()`, without the LLM, for search pages.

## Observability

How long does a question take, which step is slow, what does it cost, and which documents answered it? `onTrace` is called after every `query()` and `retrieve()`, failed ones included:

```ts
import { createRAG, formatTrace } from "@faresmekni/ragline";

const rag = createRAG({
  embedder,
  store,
  llm,
  prices: { embedding: 0.02, input: 0.15, output: 0.6 }, // US dollars per million tokens
  onTrace: (trace) => console.log(formatTrace(trace)),
});
```

```text
query "How long do refunds take?" 1.85 s (embed 98 ms, search 3 ms, rerank 293 ms, answer 1.45 s) · 1 source · 326 tokens · $0.000058
```

A trace is a plain object, ready for any logger or database: the time of each step (and of the first token, for streams), the sources and their scores, the tokens, the cost, and the error if the call failed. The built-in providers report real token counts; for custom models they are estimated. Errors thrown by `onTrace` are ignored, so logging never breaks a query. Traces contain the user's question: store them like the rest of your users' data. More in the [observability guide](https://fraesmekni.github.io/ragline/guide/observability).

## Managing documents

```ts
await rag.listDocuments(); // [{ docId: "docs/shipping.md", chunks: 3 }, ...]
await rag.deleteDocument("products/TNT-ALP2"); // e.g. a discontinued product
```

To update a document, ingest it again with the same `docId`: the old version is replaced.

## Multi-tenant apps

Set `tenantId` and every ingest and query is scoped to that tenant. Tenants never see each other's data, and leaving `tenantId` out does not bypass the check: it uses a separate `"default"` tenant.

```ts
const rag = createRAG({ embedder, store, llm, tenantId: user.orgId });
```

## Cost and abuse guards

Every pipeline has safe limits by default, so a bug in a loop or an abusive user cannot run up a large bill:

| Limit                            | Default                                              |
| -------------------------------- | ---------------------------------------------------- |
| Queries per minute, per pipeline | 600                                                  |
| Question length                  | 4,000 characters                                     |
| Answer length (`openAI.chat`)    | 1,024 tokens                                         |
| Raw text per `ingest()`          | 10 million characters                                |
| Chunks per `ingest()`            | 50,000                                               |
| Embedding tokens per `ingest()`  | 10 million (about $0.20 with text-embedding-3-small) |

```ts
const rag = createRAG({
  embedder,
  store,
  llm: openAI.chat("gpt-4o-mini", { maxOutputTokens: 500 }),
  limits: { maxQueriesPerMinute: 60, maxQuestionLength: 1000 },
});
```

A call over a limit throws a `RaglineError` with a `code` you can handle:

```ts
import { RaglineError } from "@faresmekni/ragline";

try {
  await rag.query(question);
} catch (err) {
  if (err instanceof RaglineError && err.code === "RATE_LIMITED") {
    return res.status(429).json({ error: "Slow down" });
  }
  throw err;
}
```

Codes: `LIMIT_EXCEEDED`, `RATE_LIMITED` (from your limits or the provider), `PROVIDER_ERROR`.

**Re-ingesting is cheap.** Embeddings are cached in the store: unchanged chunks reuse their stored vector, even after a restart, so only new or edited text is paid for.

```ts
await rag.ingest("./docs"); // { chunks: 380, embedded: 380, reused: 0, ... }
await rag.ingest("./docs"); // { chunks: 380, embedded: 0, reused: 380, ... }
```

**Reliable by default.** Provider calls retry rate limits, server errors and network errors with exponential backoff (honoring `Retry-After`), and time out after 60 seconds. Embedding runs in batches, 4 requests at a time.

## Security

- Retrieved documents are treated as untrusted data. They are never put in the system prompt, and they are fenced so they cannot break out of their block.
- Tenant isolation is enforced inside the store: every read, write and delete is scoped, and there is no way to call the store without a tenant.
- API keys come from the environment or your config. They are never logged, and keys, tokens and connection-string passwords are masked in every error message.
- Ingest input is validated: file types are allow-listed, file size and count are capped, symbolic links are not followed, and metadata keys that MongoDB would read as operators are rejected.
- No `eval`, no dynamic `require`, dependencies pinned, `pnpm audit` and Dependabot in CI.

## Status

v0.6: OpenAI and Ollama providers, any Vercel AI SDK model, MongoDB Atlas, Postgres and in-memory stores, hybrid search, reranking, evaluations, PDF/Word/HTML/CSV/Markdown loading (from disk or from memory), streaming, follow-up questions, metadata filters, relevance thresholds, multi-tenancy, cost guards, an embedding cache, and traces of the time, tokens and cost of every question. Start a full chat app with `npx create-ragline-app`. See the [changelog](CHANGELOG.md). Contributions welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

Docs, with guides, recipes and the API reference: **[fraesmekni.github.io/ragline](https://fraesmekni.github.io/ragline/)**. New to RAG? The **[Learn RAG](https://fraesmekni.github.io/ragline/learn/)** course explains every step with interactive demos.

## What's next

Planned, roughly in this order. Plans can change: [open an issue](https://github.com/fraesmekni/ragline/issues) to ask for what you need, or to vote on an existing one.

- **More file types:** Excel (.xlsx), PowerPoint (.pptx) and scanned PDFs (OCR).

Done in v0.6: [observability](#observability), the time, tokens, cost and sources of every question.

Done in v0.5: [reranking](#reranking), [evaluations](#evaluations), [Word, HTML and CSV files](#files-pdf-word-html-csv-markdown-and-text), login with private documents and chat history in [create-ragline-app](packages/create-ragline-app), and a [docs site](https://fraesmekni.github.io/ragline/) with guides and recipes.

## Development

```bash
corepack enable   # once, to get pnpm
pnpm install
pnpm check        # typecheck, lint, format, test, build, smoke test

# Optional: run the MongoDB tests against a real Atlas cluster.
# Put MONGODB_URI in .env (see .env.example), then:
pnpm test:integration
```

## License

MIT
