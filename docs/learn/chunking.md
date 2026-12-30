# 1. Chunking

Before anything can be searched, each document is cut into **chunks**: passages of a few sentences.

## Why cut documents at all?

Imagine giving a 200-page handbook to the model for every question. It would be slow, expensive, and the one sentence that matters would be lost in the noise. Most models also have a limit on how much text they can read at once (their **context window**).

Instead, RAG searches small passages, and gives the model only the few that are about the question. So the chunk is the unit of search: **a chunk is either found, or not.**

## Try it

<ChunkPlayground />

## Choosing a size

Chunk size is a trade-off:

| Small chunks (e.g. 200 characters)             | Large chunks (e.g. 2,000 characters)                      |
| ---------------------------------------------- | --------------------------------------------------------- |
| precise: a match is exactly about the question | more context around each fact                             |
| an idea can be split across two chunks         | one chunk can mix several topics, which blurs its meaning |
| more chunks to store and search                | fewer, longer passages in the prompt                      |

Ragline's default is **1,000 characters with 150 characters of overlap**, a common starting point. The demos in this course use 220 characters, so each chunk is one paragraph and you can see them on a map.

::: tip What is overlap for?
With overlap, the end of each chunk is repeated at the start of the next. If a key sentence falls on a boundary, it still appears whole in one of the two chunks. The cost is a little more text to store.
:::

## Cutting at the right place

A naive chunker cuts every N characters, even in the middle of a word. Ragline's chunker tries the most meaningful split first: paragraphs, then lines, then sentences, then words. That's why the passages in the demo end at a full stop whenever they can.

Some details are kept with each chunk, such as the document it comes from and, for a PDF, its page number. That's what lets an answer say "handbook.pdf, page 4".

## In code

```ts
import { createRAG, createChunker } from "@faresmekni/ragline";

const rag = createRAG({
  embedder,
  store,
  llm,
  chunker: createChunker({ size: 1000, overlap: 150 }),
});

await rag.ingest("./docs"); // loads, chunks, embeds and stores every file
```

## Things to try

1. Set the size to 800. How many passages are left, and what does each one mix?
2. Set the size to 80. Do the passages still make sense on their own?
3. Add an overlap of 50 with a size of 150. Which text is highlighted, and why?
4. Paste a page of your own notes in **Edit the text**. Which size keeps each idea in one passage?

Next: [Embeddings and search →](/learn/embeddings)
