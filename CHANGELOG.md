# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `create-ragline-app` 0.4.0: generated apps print one line per question in the terminal,
  with the time of each step, the sources, the tokens and the cost (`lib/trace.ts`, using
  Ragline's `onTrace`). On in development; in production only with `RAGLINE_TRACE=true`,
  because the lines contain users' questions. OpenAI apps include gpt-4o-mini's prices,
  Ollama apps show $0, and Claude and Gemini apps have a line to fill in. Generated apps
  depend on Ragline `^0.6.0`.

## [0.6.0] - 2026-12-31

### Added

- Observability: `onTrace` in `createRAG()` is called after every `query()` and `retrieve()`,
  failed ones included, with the time of each step (rewrite, embed, search, rerank, answer,
  first token), the sources and their scores, the tokens used and, with the new `prices`
  option, the cost in US dollars. `formatTrace()` turns a trace into one log line. Errors
  thrown by `onTrace` are ignored.
- Embedders, LLMs and rerankers receive an optional `CallOptions` argument whose `onUsage`
  reports the tokens a call used. The OpenAI, Ollama and AI SDK providers report real counts,
  and `llmReranker` passes it on to its chat model. Custom models can ignore it: their tokens
  are estimated.
- `create-ragline-app` 0.3.0: optional login (`--auth`, or the new "Add login?" question),
  with PostgreSQL or MongoDB. Email and password sign-in with Better Auth, plus Google and
  GitHub when their keys are set. Each user has private documents (Ragline's `tenantId`) and
  chats saved in the database. With a Resend key, new accounts confirm their email, "Forgot
  password?" works, and sign-up doesn't reveal which emails have an account.
  `ALLOWED_EMAILS` chooses who can sign up. Apps without login are unchanged.
- `create-ragline-app`: `RAGLINE_ADMIN_PASSWORD` for apps without login. Visitors can ask
  questions, and only someone who unlocked with the password can add and delete documents.
- A docs site at https://fraesmekni.github.io/ragline/: guides for every feature, recipes
  (Express, Next.js, database records, quality checks in CI), the app generator, and the API
  reference, now under `/api/`.
- Learn RAG: a free course for students on the docs site, with interactive demos built on
  real Ragline output: chunking, embeddings and search, hybrid search, reranking, the prompt,
  and the architecture of a RAG app.

### Changed

- `create-ragline-app` 0.3.1: with login, "Open the app and create the first account" now
  comes after `npm run dev` in the next steps. The generated README links to the docs site
  and the Learn RAG course.

### Security

- `create-ragline-app`: sign-in is limited per IP address (stored in the database) and per
  email, so faked IP addresses don't help guess passwords. Browsers that signed in before
  can't be locked out by a stranger. Request bodies are read only after the session and
  size checks. New `Strict-Transport-Security` and `Content-Security-Policy` headers.

## [0.5.0] - 2026-12-30

### Added

- Reranking: set `reranker` in `createRAG()` to re-score the retrieved chunks with a model
  that reads the question and each chunk together, then keep the best `topK`. Sources get a
  `rerankScore` and are sorted by it. New options `rerankCandidates` (default 20) and
  `minRerankScore`, also per query, plus `rerank: false` to skip it for one call.
- `@faresmekni/ragline/rerank`: `cohereReranker()`, `jinaReranker()`, `voyageReranker()`
  and `llmReranker(llm)`, which uses any chat model, so reranking also works free and
  locally with Ollama. Custom rerankers implement the new `Reranker` interface.
- Evaluations (`@faresmekni/ragline/eval`): `evaluate(rag, cases)` runs test questions and
  measures the search (`expectedDocs`: hit rate, recall, MRR) and the answers (`mustInclude`,
  and with a `judge` model, correctness against `expectedAnswer` and groundedness).
  `formatReport()` prints a summary with the questions that need a look, and
  `formatComparison()` puts several runs side by side. `retrievalOnly` tests the search
  without any LLM call.
- Word (`.docx`), HTML (`.html`, `.htm`) and CSV (`.csv`, `.tsv`) files are read by default,
  with no extra package. Word headings, lists and tables keep their structure, in any Office
  language. HTML drops scripts, styles, navigation and footers. Each CSV row becomes its own
  section of `Column: value` lines, with its row number in `metadata.row`; the delimiter is
  detected, and Windows-1252 exports from Excel are read correctly. New parsers
  `parseDocx`, `parseHtml`, `parseCsv` and `parseTsv`.
- The LLM sees the CSV row of a source, like the PDF page, so answers can cite it.
- `create-ragline-app`: the app accepts Word, HTML and CSV uploads, shows the CSV row of a
  source next to its title, and has optional reranking (`RAGLINE_RERANK=true`) with Cohere
  or the app's own chat model. Generated apps depend on Ragline `^0.5.0`.
- `rag.retrieve(question)`: the sources for a question, with the same search, filters and
  reranking as `query()`, without calling the LLM.

## [0.4.0] - 2026-12-30

### Added

- `create-ragline-app`: `npx create-ragline-app` creates a Next.js chat app with streamed
  answers, clickable citations, chat history, file upload, hybrid search and light and dark
  themes. Choose OpenAI, Claude, Gemini or Ollama, and PostgreSQL, MongoDB Atlas or in
  memory.
- `rag.ingest({ bytes, filename })`: ingest a file from memory, such as an upload, with the
  same parsers as files on disk. PDFs keep their page numbers. Custom loaders can support it
  with the new optional `Loader.loadBytes()`.

## [0.3.0] - 2026-12-29

### Added

- Vercel AI SDK adapter (`@faresmekni/ragline/ai-sdk`): use any AI SDK embedding or
  language model, e.g. Anthropic, Google, Mistral or Bedrock. Needs the `ai` package
  (versions 5 to 7), an optional peer dependency.
- PostgreSQL store (`@faresmekni/ragline/postgres`) with pgvector: Supabase, Neon, RDS or
  your own server. Creates the extension, the table and an HNSW index on first use.
  Metadata filters work on any field. Needs the `pg` package, an optional peer dependency.
- Hybrid search: `createRAG({ hybrid: true })` or `query(q, { hybrid: true })` runs a
  keyword search next to the vector search and merges them with Reciprocal Rank Fusion,
  so exact words such as product codes are found. Sources found by keyword are marked
  `keywordMatch` and kept below `minScore`. Postgres uses full-text search, MongoDB uses
  Atlas Search (index created on first use), the memory store a simple tokenizer.
- `VectorStore.keywordSearch()`, optional, for custom stores that support hybrid search.
- `mongoStore().ensureSearchIndex()`, to create the Atlas Search index from a setup
  script when `autoCreateIndex` is off. Atlas's search index limit (3 on free M0
  clusters) now gives a clear error.

## [0.2.1] - 2026-12-29

### Changed

- README: the introduction now covers v0.2 (local models with Ollama, follow-up
  questions, filters, thresholds), and the size is updated to about 50 KB.

## [0.2.0] - 2026-12-29

### Added

- Ollama provider (`@faresmekni/ragline/ollama`): free local embedders and chat models,
  no API key. Clear errors when Ollama is not running or a model is not pulled.
- Ollama falls back to the CPU when the model crashes on the GPU, and stays there
  (`gpu: false` to always use the CPU, `cpuFallback: false` to turn it off).
- The demo runs on Ollama with `RAG_PROVIDER=ollama`, embedding in small batches.

- Follow-up questions: `query(q, { history })`. The question is rewritten into a standalone
  one before the search, and the answer sees the conversation. Limited to the last 10
  messages and 20,000 characters by default (`limits.maxHistoryMessages`,
  `limits.maxHistoryLength`).
- Metadata filters: `query(q, { filter: { category: "tents", inStock: true } })`. With
  MongoDB, list the fields in `mongoStore({ filterFields })`; Ragline adds them to the
  vector index, and updates an existing index.
- Relevance thresholds, in `createRAG()` or per query: `minScore` drops weak sources, and
  `maxScoreGap` drops sources far below the best match.
- `rag.deleteDocument(docId)` and `rag.listDocuments()`.

### Changed

- The in-memory store now reports scores from 0 to 1, like Atlas Vector Search, so one
  `minScore` works with both. It used to return the raw cosine similarity (-1 to 1).
- `VectorStore.search` takes an optional fourth argument, `{ filter }`. Custom stores
  should apply it; Ragline also re-checks every result against the filter.

## [0.1.0] - 2026-12-28

First public release.

### Added

- `createRAG()` with `ingest()` and `query()`, including streaming answers with sources.
- OpenAI embedder and chat model (`@faresmekni/ragline/openai`), with retries, timeouts and
  `Retry-After` support.
- MongoDB Atlas Vector Search store (`@faresmekni/ragline/mongodb`) that creates its collection and
  vector index automatically.
- In-memory store (`@faresmekni/ragline/memory`) for tests and prototypes.
- File loader for `.txt`, `.md` (front matter, titles) and `.pdf` (page-level citations,
  via the optional `unpdf` peer dependency).
- Ingesting raw text and arrays of records, e.g. rows from an existing collection.
- Multi-tenant isolation with `tenantId` on every store call.
- Cost and abuse guards: query rate limit, input size limits, per-ingest chunk and token
  budgets, and an embedding cache that skips unchanged chunks on re-ingest.
- Prompt-injection hardening: retrieved text is quoted inside escaped `<source>` tags.
- Secret redaction in all error messages.
- Example apps: `chat-basic` and `chat-with-mongodb`.

[0.6.0]: https://github.com/fraesmekni/ragline/releases/tag/v0.6.0
[0.5.0]: https://github.com/fraesmekni/ragline/releases/tag/v0.5.0
[0.4.0]: https://github.com/fraesmekni/ragline/releases/tag/v0.4.0
[0.3.0]: https://github.com/fraesmekni/ragline/releases/tag/v0.3.0
[0.2.1]: https://github.com/fraesmekni/ragline/releases/tag/v0.2.1
[0.2.0]: https://github.com/fraesmekni/ragline/releases/tag/v0.2.0
[0.1.0]: https://github.com/fraesmekni/ragline/releases/tag/v0.1.0
