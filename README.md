# Ragline

[![CI](https://github.com/fraesmekni/ragline/actions/workflows/ci.yml/badge.svg)](https://github.com/fraesmekni/ragline/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Add **chat-with-your-data** (retrieval-augmented generation) to any Node app in about 10 lines. TypeScript-first, no Python, no heavy framework — just pluggable embedders, vector stores and LLMs with sensible defaults.

```ts
import { createRAG } from "ragline";
import { openAI } from "ragline/openai";
import { memoryStore } from "ragline/memory";

const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store: memoryStore(),
  llm: openAI.chat("gpt-4o-mini"),
});

await rag.ingest("./docs"); // a file or a folder, subfolders included
const answer = await rag.query("What is our refund policy?");

console.log(answer.text); // the grounded answer
console.log(answer.sources); // the chunks it used, for citations
```

## Why Ragline

Almost every RAG tool is Python-first. Ragline is built for the JavaScript/TypeScript ecosystem, and makes **MongoDB Atlas Vector Search a first-class store** — so a MERN developer can add RAG without leaving the database they already use.

## Install

```bash
npm install ragline   # or: pnpm add ragline / yarn add ragline
```

Requires Node 20+. Works from both ESM (`import`) and CommonJS (`require`). Set your key:

```bash
export OPENAI_API_KEY=sk-...
```

## Concepts

Ragline is two pipelines sharing one swappable core:

- **Ingest** (once): `documents → chunker → embedder → vector store`
- **Query** (per request): `question → embedder → retrieve → LLM → answer`

Every stage is an interface with a default, so you can swap any part.

| Stage    | Default                          | Swap in                     |
| -------- | -------------------------------- | --------------------------- |
| Loader   | `.txt`, `.md`, `.pdf`, recursive | your own parser or `Loader` |
| Chunker  | paragraph-aware (1000/150)       | your own `Chunker`          |
| Embedder | `openAI.embedder()`              | any `Embedder`              |
| Store    | `memoryStore()`                  | `mongoStore()`              |
| LLM      | `openAI.chat()`                  | any `LLM`                   |

## Files: text, Markdown and PDF

`rag.ingest("./docs")` reads `.txt`, `.md` and `.pdf` files, subfolders included. Hidden folders and `node_modules` are skipped.

- **PDF**: every chunk keeps its page number (`metadata.page`), and the LLM sees it, so answers can cite "handbook.pdf, page 4". Needs one extra package: `npm install unpdf`.
- **Markdown**: front matter (`title:`, `tags:`) becomes metadata.
- **Files that can't be used are reported, not silently dropped**: scanned PDFs with no text layer, broken files, and files over 20 MB.

```ts
const result = await rag.ingest("./docs");
// { documents: 42, chunks: 380, skipped: [{ docId: "docs/scan.pdf", reason: "no extractable text (scanned PDF? OCR is not supported)" }] }
```

Need another format? Add a parser:

```ts
import { createRAG, createFileLoader } from "ragline";

const rag = createRAG({
  // ...embedder, store, llm
  loader: createFileLoader({
    parsers: {
      ".html": async (bytes) => ({ text: htmlToText(new TextDecoder().decode(bytes)) }),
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
import { mongoStore } from "ragline/mongodb";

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

## Multi-tenant apps

Set `tenantId` and every ingest and query is scoped to that tenant. Tenants never see each other's data, and leaving `tenantId` out does not bypass the check: it uses a separate `"default"` tenant.

```ts
const rag = createRAG({ embedder, store, llm, tenantId: user.orgId });
```

## Security

- Retrieved documents are treated as untrusted data. They are never put in the system prompt, and they are fenced so they cannot break out of their block.
- API keys come from the environment or your config, and are never logged.

## Status

v0.1 in progress: in-memory and MongoDB Atlas stores, text/Markdown/PDF loading, OpenAI providers. Next: hardening (cost and rate guards, retries). Later: rerankers, more providers, a hosted version. Contributions welcome.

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
