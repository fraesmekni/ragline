---
layout: home

hero:
  name: Ragline
  text: Chat with your own data
  tagline: RAG for Node.js in about 10 lines of TypeScript. Your database, any model, production defaults.
  image:
    src: /logo.svg
    alt: Ragline
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: Learn how RAG works
      link: /learn/
    - theme: alt
      text: Create a full app
      link: /app/
    - theme: alt
      text: GitHub
      link: https://github.com/fraesmekni/ragline

features:
  - title: Your database, not a new one
    details: MongoDB Atlas and PostgreSQL (pgvector, Supabase, Neon) are built in. The vector index is created for you.
    link: /guide/stores
  - title: Free and private when you want it
    details: Run on local models with Ollama, with no API key. Or use OpenAI, Claude, Gemini and any Vercel AI SDK model.
    link: /guide/models
  - title: Built for real chats
    details: Streaming, follow-up questions, hybrid search for exact words, reranking, metadata filters and relevance thresholds.
    link: /guide/querying
  - title: Measure, don't guess
    details: Evaluations score the search and the answers on your own test questions, so you can see whether a setting helps.
    link: /guide/evaluations
  - title: Safe by default
    details: Tenant isolation enforced in the store, retrieved text kept out of the system prompt, cost and rate limits on every pipeline.
    link: /guide/security
  - title: Small
    details: About 40 KB with no runtime dependencies. Providers, stores, rerankers and evaluations are separate imports.
    link: /guide/concepts
---

## In 10 lines

```ts
import { createRAG } from "@faresmekni/ragline";
import { openAI } from "@faresmekni/ragline/openai";
import { postgresStore } from "@faresmekni/ragline/postgres";

const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store: postgresStore({ connectionString: process.env.DATABASE_URL }),
  llm: openAI.chat("gpt-4o-mini"),
});

await rag.ingest("./docs"); // PDF, Word, HTML, CSV, Markdown, text

const answer = await rag.query("What is our refund policy?");
console.log(answer.text); // the answer
console.log(answer.sources); // the passages it used, for citations
```

## Or start with a full app

```bash
npx create-ragline-app@latest
```

A Next.js chat app with streamed answers, clickable citations, file upload and optional login. [See what you get](/app/).

![A Ragline app answering from uploaded documents, with numbered sources](./create-ragline-app/light.png)
