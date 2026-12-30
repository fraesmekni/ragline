# 3. Better search

Search by meaning is powerful, but not perfect. Two techniques fix its main weaknesses: **hybrid search** and **reranking**.

## Hybrid search: meaning + exact words

Embeddings capture what a text is _about_. That's great for questions in natural words, but codes and names have little "meaning": to an embedding model, TNT-BRZ1, TNT-TRL3 and TNT-ALP2 look almost the same.

**Hybrid search** runs a classic keyword search next to the vector search, then merges the two lists.

<HybridDemo />

What to notice with "What is the TNT-BRZ1?":

- **Meaning search** ranks the right tent first, but only by about 0.01. With hundreds of products, that margin disappears.
- **Keyword search** finds exactly one passage: the only one that contains both "tnt" and "brz1".
- **Merged**, that passage is first and marked as an exact match.

And with "How long do refunds take?", the keyword search finds nothing, because no passage contains all of "long", "refund" and "take". That's fine: for natural questions, meaning search does the work. The two methods cover each other's weak spots.

## Reranking: a second, closer look

The vector search compares the question and each passage **separately**: each one became a vector on its own, and only the vectors are compared. It's fast, but rough.

A **reranker** reads the question and a passage **together**, and scores how well that passage _answers_ the question. It's too slow to run on every passage, so it's used on the few best candidates of the first search: find 20 fast, then rerank them carefully.

<RerankDemo />

::: warning A reranker is a model too
With "Which tent is good for winter camping?", the reranker is sure: the Alpine 2 gets 0.8 and the other tents 0. But try "How long do refunds take?": this small reranker moves a warranty passage to the top. Specialized rerankers (Cohere, Jina, Voyage) are more reliable than a small chat model. Either way, you check with an **evaluation**: a set of test questions where you know the right passage, scored before and after a change.
:::

## In code

```ts
import { cohereReranker } from "@faresmekni/ragline/rerank";

const rag = createRAG({
  embedder,
  store,
  llm,
  hybrid: true, // keyword search next to vector search
  reranker: cohereReranker(), // re-scores the 20 best candidates
});
```

To measure whether they help on your data, see [Evaluations](/guide/evaluations).

## Things to try

1. In the hybrid demo, type `mesh walls`. Which passage has both words?
2. Type `tents waterproof`. The passage says "tent", not "tents": why is it found anyway? Now type `waterproof jacket`: why is nothing found?
3. In the reranker demo, compare the scores of the winter question before and after reranking. Which order would you trust more?

Next: [The prompt and the answer →](/learn/answer)
