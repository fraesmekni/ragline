# Hybrid search

Vector search finds text with the same meaning, but it can miss exact words: product codes, names, error codes. Hybrid search runs a keyword search next to it and merges both result lists.

```ts
const rag = createRAG({ embedder, store, llm, hybrid: true });

await rag.query("Is TNT-TRL3 waterproof?"); // the TNT-TRL3 page comes first
await rag.query("Which tent is warmest?", { hybrid: false }); // or per call
```

## How it works

The keyword search returns passages that contain **every** word of the question, ignoring words such as "the" and plurals. So it is precise: it shines on codes and names, and stays out of the way for long natural questions, where vector search does the work.

Results are merged with Reciprocal Rank Fusion: a passage ranked high by either search ends up high. Every source keeps its 0 to 1 vector `score`. The ones found by the keyword search are marked `keywordMatch: true` and are kept even below `minScore`, because they match exactly.

It works with [metadata filters](/guide/querying#filter-by-metadata) and [reranking](/guide/reranking).

## Per store

Each built-in store uses its own full-text search, with no extra setup:

| Store    | Keyword search                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Postgres | Built-in full-text search, with a GIN index created for you. Set the language with `textSearchLanguage` (default `"english"`).             |
| MongoDB  | Atlas Search. Ragline creates a search index on the first hybrid query. Set the language with `textAnalyzer` (default `"lucene.english"`). |
| Memory   | A simple tokenizer, for tests and demos.                                                                                                   |

For documents in another language, set the language so plurals and common words are handled:

```ts
postgresStore({ connectionString, textSearchLanguage: "french" });
mongoStore({ uri, collection: "knowledge", textAnalyzer: "lucene.french" });
```

Search by meaning works in any language without a setting.

::: warning MongoDB free cluster (M0)
A free cluster allows 3 search indexes in total, and each collection uses 2 with hybrid search (vector and text). With `autoCreateIndex: false`, run `await store.ensureSearchIndex()` once from your setup script, next to `ensureIndex()`.
:::

## Is it worth it on your data?

Measure it: run the same test questions with and without, and compare. See [Evaluations](/guide/evaluations#compare-setups).
