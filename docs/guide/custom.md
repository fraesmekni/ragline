# Custom components

Every part of a pipeline is a small TypeScript interface. Write your own when you need a provider, a database or a file format that isn't built in. All the types are exported from `@faresmekni/ragline`.

## Embedder

Turns texts into vectors, one per text, in the same order:

```ts
import type { Embedder } from "@faresmekni/ragline";

const embedder: Embedder = {
  id: "my-provider:my-model", // turns on the embedding cache: change it when the model changes
  async embed(texts) {
    const res = await fetch("https://api.example.com/embed", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${process.env.MY_KEY}`,
      },
      body: JSON.stringify({ input: texts }),
    });
    const data = (await res.json()) as { vectors: number[][] };
    return data.vectors;
  },
};
```

## LLM

Writes an answer from a list of messages, either all at once or as a stream:

```ts
import type { LLM } from "@faresmekni/ragline";

const llm: LLM = {
  async generate(messages) {
    return callMyModel(messages); // returns the full answer as a string
  },
  async *stream(messages) {
    for await (const token of streamMyModel(messages)) yield token;
  },
};
```

Each message is `{ role: "system" | "user" | "assistant", content: string }`.

## Reporting token usage

Embedders, LLMs and rerankers receive an optional second argument. Call its `onUsage` once your provider says how many tokens the call used, and [traces](./observability) show the real counts instead of estimates:

```ts
const llm: LLM = {
  async generate(messages, options) {
    const { text, usage } = await callMyModel(messages);
    options?.onUsage?.({ inputTokens: usage.input, outputTokens: usage.output });
    return text;
  },
  async *stream(messages, options) {
    // ...yield the tokens, then report the usage at the end
  },
};
```

It is optional: a model that ignores it works the same.

## Reranker

Returns one score per passage, in the same order. Higher is better; the built-in rerankers use 0 to 1:

```ts
import type { Reranker } from "@faresmekni/ragline";

const reranker: Reranker = {
  id: "my-reranker",
  async rerank(query, passages) {
    return scoreWithMyService(query, passages); // number[]
  },
};
```

## Vector store

Three methods are required. The `scope` carries the tenant: **always filter by `scope.tenantId`**, in every method.

```ts
import type { VectorStore } from "@faresmekni/ragline";

const store: VectorStore = {
  async add(chunks) {
    // upsert by (tenantId, id); each chunk has text, docId, embedding and metadata
  },
  async search(embedding, topK, scope, options) {
    // the topK closest chunks of scope.tenantId, matching options?.filter,
    // each with a score from 0 to 1 (higher is closer)
    return [];
  },
  async deleteDocument(docId, scope) {
    // remove every chunk of docId in scope.tenantId
  },
};
```

Optional methods unlock more features:

| Method           | Enables                               |
| ---------------- | ------------------------------------- |
| `listDocuments`  | `rag.listDocuments()`                 |
| `findEmbeddings` | the embedding cache: cheap re-ingests |
| `keywordSearch`  | [hybrid search](/guide/hybrid-search) |

The built-in stores are good references: [memory](https://github.com/fraesmekni/ragline/blob/main/src/stores/memory.ts), [Postgres](https://github.com/fraesmekni/ragline/blob/main/src/stores/postgres.ts) and [MongoDB](https://github.com/fraesmekni/ragline/blob/main/src/stores/mongodb.ts).

## Chunker

Splits a text into passages:

```ts
import type { Chunker } from "@faresmekni/ragline";

const chunker: Chunker = {
  chunk: (text) => text.split(/\n## /), // e.g. one passage per Markdown section
};
```

Usually `createChunker({ size, overlap })` is enough.

## File parsers and loaders

To support another file type, add a parser to the built-in loader. See [Files and text](/guide/ingest#another-file-format). To read from somewhere other than the file system, implement `Loader`: `load(path)` returns `{ docs, skipped }`.

## Everything else

See the [API reference](/api/) for every type and option.
