# Getting started

Ragline adds "chat with your documents" (retrieval-augmented generation, or RAG) to any Node.js app. You give it documents, it answers questions from them and tells you which passages it used.

::: tip New to RAG?
The [Learn RAG](/learn/) course explains every step with interactive demos, no background needed.
:::

::: tip Want a whole app instead?
`npx create-ragline-app@latest` creates a Next.js chat app with upload, citations and optional login. See [create-ragline-app](/app/).
:::

## Install

```bash
npm install @faresmekni/ragline
```

Requires Node 20 or later. Works with ESM (`import`) and CommonJS (`require`), and with npm, pnpm, yarn and bun.

Some features need one more package, installed only if you use them:

| Feature              | Package                                                    |
| -------------------- | ---------------------------------------------------------- |
| PostgreSQL store     | `npm install pg`                                           |
| MongoDB Atlas        | `npm install mongodb`                                      |
| PDF files            | `npm install unpdf`                                        |
| Vercel AI SDK models | `npm install ai` plus a provider, e.g. `@ai-sdk/anthropic` |

## Your first pipeline

This example runs with no database and no API key: free local models with [Ollama](https://ollama.com/download) and the in-memory store.

```bash
ollama pull nomic-embed-text
ollama pull llama3.2
```

```ts
import { createRAG } from "@faresmekni/ragline";
import { ollama } from "@faresmekni/ragline/ollama";
import { memoryStore } from "@faresmekni/ragline/memory";

const rag = createRAG({
  embedder: ollama.embedder("nomic-embed-text"),
  store: memoryStore(),
  llm: ollama.chat("llama3.2"),
});

await rag.ingest({
  docId: "returns",
  text: "You can return any item within 30 days for a full refund. Used camping stoves can only be returned as a warranty claim.",
});

const answer = await rag.query("Can I return a used stove?");
console.log(answer.text);
console.log(answer.sources.map((s) => s.docId)); // ["returns"]
```

Three parts, each swappable:

- **`embedder`** turns text into vectors, so passages with the same meaning can be found.
- **`store`** keeps the passages and their vectors, and searches them.
- **`llm`** writes the answer from the passages it is given.

## Use your own files

Point `ingest()` at a folder. Subfolders are read too:

```ts
const result = await rag.ingest("./docs");
console.log(result); // { documents: 42, chunks: 380, embedded: 380, reused: 0, skipped: [] }
```

PDF, Word, HTML, CSV, Markdown and text files work. See [Files and text](/guide/ingest).

## Move to production

The in-memory store forgets everything when the process stops. For a real app, swap in your database and a cloud model if you like. Only the three lines change:

```ts
import { openAI } from "@faresmekni/ragline/openai";
import { postgresStore } from "@faresmekni/ragline/postgres";

const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"), // reads OPENAI_API_KEY
  store: postgresStore({ connectionString: process.env.DATABASE_URL }),
  llm: openAI.chat("gpt-4o-mini"),
});
```

Ragline enables pgvector and creates the table and index on first use. See [Vector stores](/guide/stores) and [AI models](/guide/models).

## Next steps

- [How it works](/guide/concepts): the two pipelines, and what each part does.
- [Asking questions](/guide/querying): streaming, follow-ups, filters and thresholds.
- [Chat API with Express](/recipes/express) or [with Next.js](/recipes/nextjs): a complete endpoint.
