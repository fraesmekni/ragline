# Observability

How long does a question take, and which step is slow? What does it cost? Which documents answered it? Pass `onTrace` and every `query()` and `retrieve()` tells you:

```ts
import { createRAG, formatTrace } from "@faresmekni/ragline";

const rag = createRAG({
  embedder,
  store,
  llm,
  prices: { embedding: 0.02, input: 0.15, output: 0.6 }, // US dollars per million tokens
  onTrace: (trace) => console.log(formatTrace(trace)),
});
```

```text
query "How long do refunds take?" 1.85 s (embed 98 ms, search 3 ms, rerank 293 ms, answer 1.45 s) · 1 source · 326 tokens · $0.000058
query "Is the TNT-TRL3 waterproof?" 1.66 s (embed 30 ms, search 1 ms, rerank 241 ms, answer 1.39 s, first token 386 ms) · 1 source · 332 tokens · $0.000058
retrieve "free shipping?" 258 ms (embed 25 ms, search 0 ms, rerank 234 ms) · 1 source · 136 tokens · $0.000021
```

::: tip New in v0.6
`onTrace`, `prices` and `formatTrace` need `@faresmekni/ragline` 0.6 or later.
:::

## What a trace contains

| Field              | What it is                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `kind`             | `"query"` or `"retrieve"`                                                                             |
| `question`         | the question as asked, and `searchQuestion` when a follow-up was rewritten                            |
| `tenantId`         | the tenant the call was scoped to                                                                     |
| `totalMs`          | the whole call, in milliseconds. For a stream, until its last token                                   |
| `timings`          | each step: `rewriteMs`, `embedMs`, `searchMs`, `rerankMs`, `answerMs`, and `firstTokenMs` for streams |
| `sources`          | `id`, `docId`, `score`, `keywordMatch` and `rerankScore` of each source, without its text             |
| `tokens`           | `embedding`, `input` and `output` (chat model), `rerankInput` and `rerankOutput` (`llmReranker`)      |
| `tokens.estimated` | `true` when a provider did not report its usage, so some counts are estimates                         |
| `cost`             | in US dollars, when `prices` is set                                                                   |
| `answerLength`     | the answer's length in characters                                                                     |
| `error`            | set when the call failed: `message`, and `code` for a `RaglineError` (e.g. `"RATE_LIMITED"`)          |

The trace is sent when the call ends: for a stream, when the stream is read to the end, fails, or the caller stops reading. Failed calls are traced too, so you see errors and rate limits. Calls rejected before they start, such as an empty question, are not.

## Tokens and cost

The built-in providers report the real token counts: OpenAI, Ollama and every model of the Vercel AI SDK. For streams, OpenAI is asked for its usage with `stream_options`; if an OpenAI-compatible server rejects it, pass `streamUsage: false` to `openAI.chat()`. A custom model that doesn't report them gets an estimate (about 4 characters per token), and `tokens.estimated` is `true`.

`prices` are per million tokens. Copy them from your provider's pricing page:

```ts
prices: {
  embedding: 0.02, // per million embedding tokens
  input: 0.15, // per million tokens the chat model reads
  output: 0.6, // per million tokens it writes
  rerank: 0.002, // per reranker call, e.g. Cohere
}
```

An `llmReranker` reports its tokens separately, and they are priced with `input` and `output`, since it usually runs on the chat model. Free local models cost nothing: leave `prices` out.

## Send traces anywhere

`onTrace` receives a plain object, so it fits any logger or database:

```ts
onTrace: async (trace) => {
  await db.collection("traces").insertOne(trace); // or pino, Datadog, PostHog...
},
```

Errors thrown by `onTrace` (or a rejected promise) are ignored, so logging can never break a query. It is not awaited either: a slow logger doesn't delay the answer.

::: warning Questions are user input
A trace contains the user's question. Treat stored traces like the rest of your users' data, and don't send them to a third-party service your users haven't agreed to.
:::

## In evaluations

[`evaluate()`](./evaluations) runs `query()` or `retrieve()` for each case, so a pipeline with `onTrace` traces every test question too: a quick way to compare the cost and speed of two setups.
