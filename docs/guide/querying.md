# Asking questions

```ts
const { text, sources } = await rag.query("What is our refund policy?");
```

`text` is the answer. `sources` are the passages it was written from, best first. Each source has:

| Field          | What it is                                                                    |
| -------------- | ----------------------------------------------------------------------------- |
| `text`         | the passage                                                                   |
| `docId`        | the document it comes from                                                    |
| `metadata`     | e.g. `page` for PDFs, `row` for CSV, your own fields                          |
| `score`        | how close its meaning is to the question, from 0 to 1                         |
| `keywordMatch` | `true` when [hybrid search](/guide/hybrid-search) found it by its exact words |
| `rerankScore`  | how well it answers the question, with a [reranker](/guide/reranking)         |

The answer cites sources as `[1]`, `[2]`, in the order of `sources`, so you can turn them into links. When no passage is relevant, the model says it doesn't know instead of guessing.

## Streaming

Pass `stream: true` to get tokens as they arrive. The sources are ready before the first token, so a chat UI can show citations straight away:

```ts
const { textStream, sources } = await rag.query("Summarise the handbook", {
  stream: true,
});

showSources(sources);
for await (const token of textStream) {
  process.stdout.write(token);
}
```

Stop reading the stream (with `break`) when the user leaves, so you stop generating and paying for tokens. See [Chat API with Express](/recipes/express).

## Follow-up questions

Pass the conversation so far as `history`, so questions like "how much is it?" work:

```ts
import type { HistoryMessage } from "@faresmekni/ragline";

const history: HistoryMessage[] = [
  { role: "user", content: "Do you sell a tent for winter camping?" },
  { role: "assistant", content: "Yes, the Alpine 2 Tent [1]." },
];
const answer = await rag.query("How much is it?", { history });
```

Ragline rewrites the follow-up into a standalone question before searching ("How much is the Alpine 2 Tent?"), with one short extra LLM call, and the answer sees the conversation. Pass `rewriteQuestion: false` to skip the rewrite.

Only the last 10 messages (and 20,000 characters) are used, so a long chat never grows the prompt without bound. Change it with `limits.maxHistoryMessages` and `limits.maxHistoryLength`.

## Filter by metadata

Search only the passages whose metadata matches: one category, in-stock products, one product line. A list means "any of these":

```ts
await rag.query("Which tent is best for snow?", {
  filter: { category: "tents", inStock: true },
});
await rag.query("What's on sale?", { filter: { category: ["tents", "boots"] } });
```

The metadata comes from what you ingested (`{ text, metadata: { category: "tents" } }`) or from the loader (`page`, `title`...). The filter runs inside the vector search, so it stays fast. Filters can only match fields inside `metadata`, never the tenant.

With MongoDB, list the fields you filter on in `filterFields`. See [Vector stores](/guide/stores#mongodb-atlas).

## Relevance threshold

Every source has a `score` from 0 to 1. Set `minScore` to drop sources that are only loosely related, so users don't see irrelevant citations:

```ts
const rag = createRAG({ embedder, store, llm, minScore: 0.7 }); // for every query
await rag.query(question, { minScore: 0.7 }); // or for one
```

With OpenAI embeddings, scores for text on the same topic tend to sit close together (often 0.6 to 0.9), so a fixed threshold alone is coarse. Add `maxScoreGap` to also drop sources far below the best match. It adapts to each question:

```ts
const rag = createRAG({ embedder, store, llm, minScore: 0.72, maxScoreGap: 0.08 });
```

Look at the scores on your own data to choose the values, or measure them with [evaluations](/guide/evaluations). If nothing passes, the model answers that it doesn't know.

## How many sources

`topK` sets how many passages are used per answer (default 4). More sources give the model more to work with, but make the prompt longer and slower:

```ts
await rag.query(question, { topK: 8 });
```

## Search without an answer

`rag.retrieve()` runs the same search, filters and reranking as `query()`, without the LLM. Use it for search pages, or to check what the model would see:

```ts
const sources = await rag.retrieve("refund policy", { topK: 10 });
```

## Every option

Options passed to `query()` override the ones given to `createRAG()` for that call:

| Option             | Default                | See                                         |
| ------------------ | ---------------------- | ------------------------------------------- |
| `stream`           | `false`                | [Streaming](#streaming)                     |
| `history`          | none                   | [Follow-up questions](#follow-up-questions) |
| `rewriteQuestion`  | `true`                 | [Follow-up questions](#follow-up-questions) |
| `filter`           | none                   | [Filter by metadata](#filter-by-metadata)   |
| `topK`             | 4                      | [How many sources](#how-many-sources)       |
| `minScore`         | 0                      | [Relevance threshold](#relevance-threshold) |
| `maxScoreGap`      | 1                      | [Relevance threshold](#relevance-threshold) |
| `hybrid`           | `false`                | [Hybrid search](/guide/hybrid-search)       |
| `rerank`           | `true` with a reranker | [Reranking](/guide/reranking)               |
| `rerankCandidates` | 20                     | [Reranking](/guide/reranking)               |
| `minRerankScore`   | 0                      | [Reranking](/guide/reranking)               |
