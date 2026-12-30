# 2. Embeddings and search

How does a computer know that "How long do refunds take?" is about the passage "Refunds go back to the original payment method within 5 business days"? They share almost no words.

The answer is **embeddings**.

## Text as a point in space

An **embedding model** reads a text and outputs a list of numbers, called a **vector**. The model was trained so that texts with similar meanings get similar vectors. Each number is like a coordinate, so you can think of every text as a point in space, where nearby points mean similar things.

The model used here (nomic-embed-text) outputs 768 numbers per text. Nobody can picture 768 dimensions, so the map below squeezes them into 2 (with a method called PCA). The groups you see are real: the model was never told which document each passage came from.

<EmbeddingMap />

::: warning The map is a simplification
Squeezing 768 dimensions into 2 loses information, so distances on the map are only approximate. The scores in the list are exact: they're computed on the full vectors.
:::

## How the search works

1. The question goes through **the same embedding model** as the passages, so it becomes a point in the same space (the star).
2. The vector store compares the question's vector with every passage's vector, and gives each a **score** from 0 (unrelated) to 1 (same meaning). This measure is called **cosine similarity**.
3. It keeps the best **topK** passages, and drops any below **minScore**.

That's **retrieval**. Real vector stores such as PostgreSQL with pgvector or MongoDB Atlas use special indexes, so this stays fast with millions of passages.

## Why a minimum score matters

Pick "What is the capital of France?". Every passage still gets a score, because the search always finds _something_ closest. But the best one is only around 0.68, far below the scores of real matches (0.8 and up). With `minScore` at 0.72, nothing is kept, and the model is told it found nothing. Without a minimum, it would be handed tent descriptions to answer a question about France.

The right threshold depends on the embedding model and your documents, so you choose it by looking at real scores, like the ones above.

## In code

```ts
import { createRAG } from "@faresmekni/ragline";
import { ollama } from "@faresmekni/ragline/ollama";
import { memoryStore } from "@faresmekni/ragline/memory";

const rag = createRAG({
  embedder: ollama.embedder("nomic-embed-text"), // the same model for passages and questions
  store: memoryStore(),
  llm: ollama.chat("llama3.2"),
  topK: 3,
  minScore: 0.72,
});

// Only the search, without asking the LLM:
const sources = await rag.retrieve("How long do refunds take?");
console.log(sources.map((s) => [s.docId, s.score]));
```

## Things to try

1. Pick "Which tent is good for winter camping?". Where does the star land? Which tent wins, and by how much?
2. Pick the France question and lower the minimum score until passages are kept. Would you want the model to answer from them?
3. Hover the orange warranty passages. One of them sits close to the returns. Read it: what does it have in common with them?
4. Set topK to 1. When could keeping a single passage be a problem?

Next: [Better search →](/learn/better-search)
