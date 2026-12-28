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

await rag.ingest("./docs"); // a file, a folder, or raw text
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

| Stage    | Default                      | Swap in            |
| -------- | ---------------------------- | ------------------ |
| Loader   | text + markdown files        | your own `Loader`  |
| Chunker  | character chunker (1000/150) | your own `Chunker` |
| Embedder | `openAI.embedder()`          | any `Embedder`     |
| Store    | `memoryStore()`              | MongoDB (coming)   |
| LLM      | `openAI.chat()`              | any `LLM`          |

## Streaming

```ts
for await (const token of rag.stream("Summarise the handbook")) {
  process.stdout.write(token);
}
```

## Status

v0.1 — in-memory store and OpenAI providers. On the roadmap: MongoDB Atlas store, PDF loader, rerankers, and a hosted version. Contributions welcome.

## Development

```bash
corepack enable   # once, to get pnpm
pnpm install
pnpm check        # typecheck, lint, format, test, build, smoke test
```

## License

MIT
