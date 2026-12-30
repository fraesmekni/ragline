# Reranking

Embeddings compare the question and each passage separately, so the best passage is often found but not ranked first. A reranker reads the question and each passage **together** and scores how well the passage answers it.

Ragline retrieves 20 candidates, lets the reranker score them, and keeps the best `topK`:

```ts
import { cohereReranker } from "@faresmekni/ragline/rerank";

const rag = createRAG({ embedder, store, llm, reranker: cohereReranker() });

const { sources } = await rag.query("Can I get my money back?");
sources[0].rerankScore; // how well it answers, from 0 to 1, e.g. 0.97
```

## Rerankers

| Reranker           | Needs                                 | Default model        |
| ------------------ | ------------------------------------- | -------------------- |
| `cohereReranker()` | `COHERE_API_KEY`                      | `rerank-v4.0-pro`    |
| `jinaReranker()`   | `JINA_API_KEY`                        | `jina-reranker-v3.5` |
| `voyageReranker()` | `VOYAGE_API_KEY`                      | `rerank-2.5`         |
| `llmReranker(llm)` | any chat model, e.g. Ollama: **free** | your model           |

Pick another model with `{ model: "..." }`.

## Free and local

`llmReranker` asks your chat model to score each passage, in short calls that run in parallel, so it works fully locally:

```ts
import { ollama } from "@faresmekni/ragline/ollama";
import { llmReranker } from "@faresmekni/ragline/rerank";

const rag = createRAG({
  embedder: ollama.embedder("nomic-embed-text"),
  store,
  llm: ollama.chat("llama3.2"),
  reranker: llmReranker(ollama.chat("llama3.2", { temperature: 0 })),
  rerankCandidates: 10, // passages to score (default 20)
  minRerankScore: 0.5, // drop passages that don't answer the question
});

await rag.query("What's the warranty?", { rerank: false }); // skip it for one call
```

## Options

| Option             | Default | What it does                                                       |
| ------------------ | ------- | ------------------------------------------------------------------ |
| `reranker`         | none    | the reranker to use                                                |
| `rerankCandidates` | 20      | passages retrieved and scored, before keeping the best `topK`      |
| `minRerankScore`   | 0       | drops passages scored below this, even when their meaning is close |
| `rerank`           | `true`  | per call: set `false` to skip the reranker                         |

Sources are then sorted by `rerankScore`. `minScore` and `maxScoreGap` still apply to the candidates first, and reranking works with hybrid search and metadata filters.

## Cost

Reranking costs one extra request per question, or one per candidate with `llmReranker`, so answers start a little later. Check that it helps on your data with [evaluations](/guide/evaluations#compare-setups).

## Another reranking service

Implement `Reranker`: `rerank(query, passages)` returns one score per passage. See [Custom components](/guide/custom#reranker).
