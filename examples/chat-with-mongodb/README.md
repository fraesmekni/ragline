# Chat with your MongoDB data in 5 minutes

A help-center chat for a fictional outdoor-gear shop. It answers from two kinds of data, with citations:

- **Documents**: a returns policy and a shipping FAQ (Markdown), and a warranty guide (PDF, cited by page).
- **Data you already have in MongoDB**: a `products` collection, turned into searchable knowledge with one `ingest()` call.

Answers stream in token by token, and every answer lists the sources it used.

## What you need

- Node 20 or newer
- A free [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) cluster (M0 is enough), with your IP address in **Network Access** and a database user with **Read and write to any database**
- An [OpenAI API key](https://platform.openai.com/api-keys). A full run of this demo costs well under $0.01. Or no key at all, with [Ollama](#free-and-local-with-ollama).

## Run it

```bash
git clone https://github.com/fraesmekni/ragline.git
cd ragline
corepack enable && pnpm install && pnpm build
cd examples/chat-with-mongodb
cp .env.example .env   # then fill in OPENAI_API_KEY and MONGODB_URI
```

```bash
pnpm seed     # creates a sample `products` collection
pnpm ingest   # makes the docs and the products searchable
pnpm start    # open http://localhost:3000
```

The first `pnpm ingest` takes a minute while Atlas builds the vector search index. Ragline creates the index for you. Run `pnpm ingest` again and it finishes in seconds: unchanged text is not embedded again.

## Free and local, with Ollama

Run the same demo on your own machine with free models, and no API key:

1. Install [Ollama](https://ollama.com/download), then download the two models (about 2.3 GB):
   ```bash
   ollama pull nomic-embed-text
   ollama pull llama3.2
   ```
2. Add `RAG_PROVIDER=ollama` to your `.env` (`OPENAI_API_KEY` is then not needed).
3. Run `pnpm ingest` and `pnpm start` as above.

The Ollama data goes into its own collection, `knowledge_ollama`, because each embedding model produces vectors of a different size. Small local models are slower and less precise than `gpt-4o-mini`, especially without a GPU; try a larger one such as `qwen2.5:7b` in `rag.js` if your machine can run it. If the model crashes on your GPU, Ragline switches to the CPU by itself and prints a warning.

## Try asking

- What is your refund policy?
- Which tent should I buy for winter camping?
- Is my stove still under warranty after 18 months?
- How much is shipping on a $60 order?
- Can I return a rain jacket? (It is marked final sale.)

## How it works

| File                     | What it does                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------- |
| [`rag.js`](rag.js)       | The whole RAG setup: embedder, MongoDB store, LLM and limits, for OpenAI or Ollama. |
| [`seed.js`](seed.js)     | Creates the sample `products` collection. In your app, this data already exists.    |
| [`ingest.js`](ingest.js) | Ingests the `docs/` folder, then every product as one document.                     |
| [`server.js`](server.js) | An Express endpoint that streams the answer as server-sent events, sources first.   |
| [`public/`](public/)     | The chat page: plain HTML, CSS and JavaScript.                                      |

To use your own data, replace the files in `docs/` and change the `products` part of `ingest.js` to read your collection.

The data lives in the `ragline_demo` database: `knowledge` holds the chunks and their embeddings, and `products` holds the sample catalog. Drop the database to start over.
