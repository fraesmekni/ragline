# AI models

A pipeline uses two models: an **embedder**, which turns text into vectors for search, and a chat model (**`llm`**), which writes the answers. They can come from different providers.

| Provider                | Embeddings | Chat | Needs                          |
| ----------------------- | ---------- | ---- | ------------------------------ |
| OpenAI                  | ✓          | ✓    | `OPENAI_API_KEY`               |
| Ollama (local)          | ✓          | ✓    | nothing: free, on your machine |
| Vercel AI SDK providers | ✓ (most)   | ✓    | the provider's own API key     |

## OpenAI

```ts
import { openAI } from "@faresmekni/ragline/openai";

const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store,
  llm: openAI.chat("gpt-4o-mini"),
});
```

The key is read from `OPENAI_API_KEY`, or passed as `{ apiKey }`. Options:

| Option            | Default                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `apiKey`          | `process.env.OPENAI_API_KEY`                                                               |
| `baseURL`         | `https://api.openai.com/v1`, or any OpenAI-compatible API (Azure, gateways, local servers) |
| `maxRetries`      | 3                                                                                          |
| `timeoutMs`       | 60,000                                                                                     |
| `maxOutputTokens` | 1,024 (chat only)                                                                          |
| `temperature`     | the provider's default (chat only)                                                         |

## Local models with Ollama

Run everything on your own machine: free, private, and no API key. Install [Ollama](https://ollama.com/download), pull the models, and swap the providers:

```bash
ollama pull nomic-embed-text
ollama pull llama3.2
```

```ts
import { ollama } from "@faresmekni/ragline/ollama";

const rag = createRAG({
  embedder: ollama.embedder("nomic-embed-text"),
  store,
  llm: ollama.chat("llama3.2"),
});
```

- Ollama runs at `http://localhost:11434` by default. Set `OLLAMA_HOST` or pass `{ host }` for another machine.
- If Ollama is not running, or a model has not been pulled, the error says what to run.
- Pass `contextLength` to `ollama.chat()` if you retrieve many passages or keep long conversations: Ollama cuts prompts that don't fit.

**GPU crashes.** If the model crashes on the GPU (a common graphics driver problem on Windows), Ragline retries on the CPU and stays there, with a one-line warning: slower, but it keeps working. Pass `{ gpu: false }` to always use the CPU, or `{ cpuFallback: false }` to get the error instead.

::: warning Not for serverless hosts
Ollama runs as a program on a machine. It can't run on Vercel or other serverless hosts. Deploy it on a server, or use a cloud model there.
:::

## Any model with the Vercel AI SDK

Pass [AI SDK](https://ai-sdk.dev) models straight to Ragline: Anthropic, Google, Mistral, Amazon Bedrock, Azure, Groq, and every other AI SDK provider.

```bash
npm install ai @ai-sdk/openai @ai-sdk/anthropic
```

```ts
import { openai } from "@ai-sdk/openai";
import { anthropic } from "@ai-sdk/anthropic";
import { aiSdk } from "@faresmekni/ragline/ai-sdk";

const rag = createRAG({
  embedder: aiSdk.embedder(openai.embedding("text-embedding-3-small")),
  store,
  llm: aiSdk.chat(anthropic("claude-sonnet-5-6")),
});
```

Each provider reads its own API key from the environment, as usual with the AI SDK. `aiSdk.chat()` takes `maxOutputTokens` (default 1024), `temperature`, `maxRetries`, `headers` and `providerOptions`; `aiSdk.embedder()` takes `dimensions`. Works with AI SDK 5, 6 and 7.

Claude has no embedding model, so pair it with an embedder from another provider, as above.

## Choosing an embedding model

Each embedding model makes vectors of its own size and its own meaning, so vectors from two models can't be compared.

- **Use one collection or table per embedding model.**
- **If you change the embedding model, ingest your documents again** into an empty store.

Changing the chat model is free: it doesn't touch the stored vectors.

## Your own model

Any object with the right methods works. See [Custom components](/guide/custom).
