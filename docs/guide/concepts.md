# How it works

Ragline is two pipelines that share one set of parts.

**Ingest** runs once per document:

```text
file or text → loader → chunker → embedder → vector store
```

**Query** runs for every question:

```text
question → embedder → search → rerank (optional) → LLM → answer and sources
```

1. The **loader** reads a file into text, keeping useful details such as page numbers.
2. The **chunker** splits the text into passages of about 1,000 characters, at paragraph and sentence boundaries, with 150 characters of overlap so an idea that crosses a boundary is still found.
3. The **embedder** turns each passage into a vector: a list of numbers where similar meanings sit close together.
4. The **store** saves the passages and vectors, and finds the closest ones to a question.
5. The optional **reranker** reads the question and each passage together, and puts the best answers first.
6. The **LLM** writes the answer from the passages, and cites them as `[1]`, `[2]`.

## Every part is swappable

| Part     | Default                                 | Swap in                                        |
| -------- | --------------------------------------- | ---------------------------------------------- |
| Loader   | PDF, Word, HTML, CSV, Markdown, text    | your own parser or `Loader`                    |
| Chunker  | paragraph-aware, 1,000 / 150 characters | `createChunker({ size, overlap })` or your own |
| Embedder | required                                | OpenAI, Ollama, any AI SDK model, your own     |
| Store    | required                                | memory, MongoDB Atlas, PostgreSQL, your own    |
| LLM      | required                                | OpenAI, Ollama, any AI SDK model, your own     |
| Reranker | none                                    | Cohere, Jina, Voyage, your LLM, your own       |

Each part is a small TypeScript interface, so writing your own takes a few lines. See [Custom components](/guide/custom).

## What `createRAG()` takes

```ts
import { createRAG, createChunker } from "@faresmekni/ragline";

const rag = createRAG({
  embedder, // required
  store, // required
  llm, // required
  chunker: createChunker({ size: 800, overlap: 100 }),
  tenantId: "acme", // see Multi-tenant apps
  topK: 4, // passages per answer
  minScore: 0.7, // see Asking questions
  hybrid: true, // see Hybrid search
  reranker, // see Reranking
  limits: { maxQueriesPerMinute: 60 }, // see Limits and errors
});
```

Only `embedder`, `store` and `llm` are required. Every option is listed in the [API reference](/api/interfaces/index.RAGConfig.html).

## What you get back

| Method                           | Returns                                                   |
| -------------------------------- | --------------------------------------------------------- |
| `rag.ingest(source)`             | counts of documents, chunks, embeddings and skipped files |
| `rag.query(question)`            | `{ text, sources }`                                       |
| `rag.query(q, { stream: true })` | `{ textStream, sources }`                                 |
| `rag.retrieve(question)`         | the sources only, with no LLM call                        |
| `rag.listDocuments()`            | `[{ docId, chunks }]`                                     |
| `rag.deleteDocument(docId)`      | nothing                                                   |

Each source has the passage `text`, its `docId`, its `metadata` (such as `page` for PDFs) and a `score` from 0 to 1.

## Imports

The core is about 40 KB with no runtime dependencies. Everything else is a separate import, so you only load what you use:

| Import                         | Contains                               |
| ------------------------------ | -------------------------------------- |
| `@faresmekni/ragline`          | `createRAG`, loaders, chunker, errors  |
| `@faresmekni/ragline/openai`   | `openAI.embedder()`, `openAI.chat()`   |
| `@faresmekni/ragline/ollama`   | `ollama.embedder()`, `ollama.chat()`   |
| `@faresmekni/ragline/ai-sdk`   | `aiSdk.embedder()`, `aiSdk.chat()`     |
| `@faresmekni/ragline/memory`   | `memoryStore()`                        |
| `@faresmekni/ragline/postgres` | `postgresStore()`                      |
| `@faresmekni/ragline/mongodb`  | `mongoStore()`                         |
| `@faresmekni/ragline/rerank`   | Cohere, Jina, Voyage and LLM rerankers |
| `@faresmekni/ragline/eval`     | `evaluate()` and reports               |
