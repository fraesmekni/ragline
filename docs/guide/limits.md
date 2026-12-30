# Limits and errors

Every pipeline has safe limits by default, so a bug in a loop or an abusive user can't run up a large bill.

| Limit                            | Option                              | Default                                              |
| -------------------------------- | ----------------------------------- | ---------------------------------------------------- |
| Queries per minute, per pipeline | `maxQueriesPerMinute`               | 600                                                  |
| Question length                  | `maxQuestionLength`                 | 4,000 characters                                     |
| Raw text per `ingest()`          | `maxTextLength`                     | 10 million characters                                |
| Chunks per `ingest()`            | `maxChunksPerIngest`                | 50,000                                               |
| Embedding tokens per `ingest()`  | `maxEmbeddingTokensPerIngest`       | 10 million (about $0.20 with text-embedding-3-small) |
| History messages per query       | `maxHistoryMessages`                | 10                                                   |
| History length per query         | `maxHistoryLength`                  | 20,000 characters                                    |
| Answer length                    | `maxOutputTokens` on the chat model | 1,024 tokens                                         |

```ts
const rag = createRAG({
  embedder,
  store,
  llm: openAI.chat("gpt-4o-mini", { maxOutputTokens: 500 }),
  limits: { maxQueriesPerMinute: 60, maxQuestionLength: 1000 },
});
```

Use `Infinity` to turn a limit off. Cached passages don't count towards the embedding token limit.

## Handling errors

A call over a limit throws a `RaglineError` with a `code` you can handle:

```ts
import { RaglineError } from "@faresmekni/ragline";

try {
  await rag.query(question);
} catch (err) {
  if (err instanceof RaglineError && err.code === "RATE_LIMITED") {
    return res.status(429).json({ error: "Slow down" });
  }
  if (err instanceof RaglineError && err.code === "LIMIT_EXCEEDED") {
    return res.status(400).json({ error: "That question is too long." });
  }
  throw err;
}
```

| Code             | When                                                       |
| ---------------- | ---------------------------------------------------------- |
| `LIMIT_EXCEEDED` | a question, a text or an ingest is over one of your limits |
| `RATE_LIMITED`   | too many queries, from your limits or from the provider    |
| `PROVIDER_ERROR` | the model provider failed after its retries                |

Keys, tokens and connection-string passwords are masked in every error message, so errors are safe to log.

## Retries and timeouts

Provider calls retry rate limits, server errors and network errors with exponential backoff, honoring `Retry-After`, and time out after 60 seconds per attempt. Change it on the provider:

```ts
openAI.chat("gpt-4o-mini", { maxRetries: 5, timeoutMs: 30_000 });
```

## Keeping costs down

- **Re-ingesting is cheap.** Embeddings are cached in the store, so only new or edited text is paid for. See [Files and text](/guide/ingest#re-ingesting-is-cheap).
- **Cap the answer.** `maxOutputTokens` limits the cost of every answer.
- **Fewer sources.** A smaller `topK` makes the prompt shorter.
- **Follow-ups.** With `history`, the question rewrite is one extra short call. Pass `rewriteQuestion: false` if your questions stand on their own.
- **Local models.** [Ollama](/guide/models#local-models-with-ollama) costs nothing per question.
