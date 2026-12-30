# create-ragline-app

Create a **"chat with your documents" app** in one command: Next.js, streamed answers with citations, file upload, and your choice of AI model and database.

```bash
npx create-ragline-app@latest
```

![The generated app: a chat answering from uploaded documents, with numbered sources](https://raw.githubusercontent.com/fraesmekni/ragline/main/docs/create-ragline-app/light.png)

## What you get

- **A polished chat interface:** streamed answers, clickable `[1]` citations that open the passage they come from, follow-up questions, chat history, stop and retry, light and dark themes, works on phones.
- **A knowledge base in the sidebar:** drag and drop PDF, Markdown or text files, see what's indexed, delete documents.
- **Hybrid search:** keyword search next to vector search, so product codes and names are found too.
- **Sample documents**, so the app answers questions the first time you open it.
- **A setup screen** that tells you which keys are missing, instead of an error.
- **Small, readable code:** one file (`lib/rag.ts`) knows your model and database. Everything else is plain Next.js you can change.

## Choices

| AI model                  | Needs                                                     |
| ------------------------- | --------------------------------------------------------- |
| OpenAI (gpt-4o-mini)      | `OPENAI_API_KEY`                                          |
| Claude (claude-haiku-5-5) | `ANTHROPIC_API_KEY`, plus `OPENAI_API_KEY` for embeddings |
| Gemini (gemini-3.5-flash) | `GOOGLE_GENERATIVE_AI_API_KEY`                            |
| Ollama (llama3.2, local)  | Nothing: free, runs on your machine                       |

| Database                            | Needs                                         |
| ----------------------------------- | --------------------------------------------- |
| In memory                           | Nothing: for trying it out, resets on restart |
| PostgreSQL (Supabase, Neon, RDS...) | `DATABASE_URL`                                |
| MongoDB Atlas                       | `MONGODB_URI`                                 |

## Options

```bash
npx create-ragline-app my-app --model ollama --store postgres
```

| Option         | Values                                                  |
| -------------- | ------------------------------------------------------- |
| `--model`      | `openai`, `anthropic`, `google`, `ollama`               |
| `--store`      | `memory`, `postgres`, `mongodb`                         |
| `--no-install` | Don't install dependencies                              |
| `--yes`, `-y`  | Use defaults (OpenAI, in memory) for anything not given |

Works with npm, pnpm (`pnpm create ragline-app`), yarn and bun. Requires Node 20+ (22+ for Gemini).

## Before you deploy

The generated app has no login. Set `RAGLINE_READ_ONLY=true` for a public demo, or add authentication before real users get access. The generated README explains how.

Built on [Ragline](https://github.com/fraesmekni/ragline), the TypeScript RAG library for Node.js. MIT licensed.
