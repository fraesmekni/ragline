# create-ragline-app

Create a **"chat with your documents" app** in one command: Next.js, streamed answers with citations, file upload, and your choice of AI model and database.

```bash
npx create-ragline-app@latest
```

![The generated app: a chat answering from uploaded documents, with numbered sources](https://raw.githubusercontent.com/fraesmekni/ragline/main/docs/create-ragline-app/light.png)

## What you get

- **A polished chat interface:** streamed answers, clickable `[1]` citations that open the passage they come from, follow-up questions, chat history, stop and retry, light and dark themes, works on phones.
- **A knowledge base in the sidebar:** drag and drop PDF, Word, HTML, CSV, Markdown or text files, see what's indexed, delete documents.
- **Hybrid search:** keyword search next to vector search, so product codes and names are found too.
- **Optional reranking** (`RAGLINE_RERANK=true`): the sources are re-scored before answering, with Cohere or your own chat model.
- **Sample documents**, so the app answers questions the first time you open it.
- **Optional login** (`--auth`, with PostgreSQL or MongoDB): email and password, Google and GitHub buttons when their keys are set, private documents per user, chats saved in your database. Add a [Resend](https://resend.com) key to confirm emails and reset passwords.
- **A setup screen** that tells you which keys are missing, instead of an error.
- **A trace line per question** in your terminal: how long it took, which step was slow, the sources, the tokens and the cost.
- **Small, readable code:** one file (`lib/rag.ts`) knows your model and database. Everything else is plain Next.js you can change.

## How it works

1. Run the command, pick an AI model and a database with the arrow keys.
2. Add your keys to `.env.local` (the app shows which ones are missing), then `npm run dev`.
3. Drop your PDF, Word, HTML, CSV or text files in the sidebar and ask questions. Every answer links to the passages it comes from.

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

| Option         | Values                                                            |
| -------------- | ----------------------------------------------------------------- |
| `--model`      | `openai`, `anthropic`, `google`, `ollama`                         |
| `--store`      | `memory`, `postgres`, `mongodb`                                   |
| `--auth`       | Add login (PostgreSQL or MongoDB). `--no-auth`: no login          |
| `--no-install` | Don't install dependencies                                        |
| `--yes`, `-y`  | Use defaults (OpenAI, in memory, no login) for anything not given |

Works with npm, pnpm (`pnpm create ragline-app`), yarn and bun. Requires Node 20+ (22+ for Gemini).

## Limitations

- **Files:** PDF, Word (.docx), HTML, CSV, Markdown and text. No scanned PDFs (no OCR), old .doc files or .xlsx. Up to 20 MB per file, and 4.5 MB per upload on Vercel.
- **MongoDB Atlas free cluster (M0):** it allows 3 search indexes in total, and hybrid search uses 2 per app. One app with hybrid search fits on a free cluster; set `RAGLINE_HYBRID=false` to fit up to three, or use a paid cluster.
- **Keyword search** is set up for English. Other languages need one setting in `lib/rag.ts`. Search by meaning works in any language.
- **Chat history** is saved in the browser without login, so it doesn't follow users across devices. With login, it's saved in your database.
- **Ollama** runs locally: it can't be deployed to Vercel or other serverless hosts.
- **In-memory** storage resets on restart: use PostgreSQL or MongoDB for anything real.

The generated README lists every limit and how to work around it.

## What's next

- Answer-quality checks in the app, built on Ragline's evaluations

[Open an issue](https://github.com/fraesmekni/ragline/issues) to ask for what you need.

## Before you deploy

Without `--auth`, the generated app has no login: set `RAGLINE_ADMIN_PASSWORD` so visitors can ask questions but only you can add and delete documents, or `RAGLINE_READ_ONLY=true` for a demo. With `--auth`, set up emails and `ALLOWED_EMAILS` to choose who can sign up. The generated README explains how.

Built on [Ragline](https://github.com/fraesmekni/ragline), the TypeScript RAG library for Node.js. MIT licensed.

Docs: [fraesmekni.github.io/ragline/app](https://fraesmekni.github.io/ragline/app/). New to RAG? [Learn RAG](https://fraesmekni.github.io/ragline/learn/) explains how the app finds its answers, with interactive demos.
