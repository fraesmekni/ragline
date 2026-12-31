# create-ragline-app

Create a "chat with your documents" app in one command: Next.js, streamed answers with citations, file upload, your choice of AI model and database, and optional login.

```bash
npx create-ragline-app@latest
```

Pick an AI model and a database with the arrow keys, add your keys to `.env.local`, then `npm run dev`.

![The generated app: a chat answering from uploaded documents, with numbered sources](../create-ragline-app/light.png)

## What you get

- **A polished chat interface:** streamed answers, clickable `[1]` citations that open the passage they come from, follow-up questions, chat history, stop and retry, light and dark themes, works on phones.
- **A knowledge base in the sidebar:** drag and drop PDF, Word, HTML, CSV, Markdown or text files, see what's indexed, delete documents.
- **Hybrid search:** keyword search next to vector search, so product codes and names are found too.
- **Optional reranking** (`RAGLINE_RERANK=true`): the sources are re-scored before answering, with Cohere or your own chat model.
- **Sample documents**, so the app answers questions the first time you open it.
- **Optional login** (`--auth`): private documents and chat history per user. See [Login and accounts](/app/login).
- **A setup screen** that tells you which keys are missing, instead of an error.
- **A trace line per question** in your terminal: how long it took, which step was slow, the sources, the tokens and the cost. See [observability](/guide/observability).
- **Small, readable code:** one file (`lib/rag.ts`) knows your model and database. Everything else is plain Next.js you can change.

![The same app in dark mode](../create-ragline-app/dark.png)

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

Skip the questions with flags:

```bash
npx create-ragline-app my-app --model ollama --store postgres --auth
```

| Option         | Values                                                            |
| -------------- | ----------------------------------------------------------------- |
| `--model`      | `openai`, `anthropic`, `google`, `ollama`                         |
| `--store`      | `memory`, `postgres`, `mongodb`                                   |
| `--auth`       | Add login (PostgreSQL or MongoDB). `--no-auth`: no login          |
| `--no-install` | Don't install dependencies                                        |
| `--yes`, `-y`  | Use defaults (OpenAI, in memory, no login) for anything not given |

Works with npm, pnpm (`pnpm create ragline-app`), yarn and bun. Requires Node 20+ (22+ for Gemini).

## The files

| File                         | What it does                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `lib/rag.ts`                 | Your AI model and database. The only file that knows about them.                                              |
| `lib/server.ts`              | Creates the pipeline once, adds the sample docs to an empty knowledge base, turns errors into clear messages. |
| `app/api/chat/route.ts`      | Answers a question as a stream: sources first, then the answer token by token.                                |
| `app/api/documents/route.ts` | Lists, uploads and deletes documents.                                                                         |
| `components/`                | The chat interface. Colors and spacing are in `app/globals.css`.                                              |

To change the model or the database later, edit `lib/rag.ts`. Every option from this guide works there: see [AI models](/guide/models) and [Vector stores](/guide/stores).

## Settings

| Variable                 | What it does                                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `RAGLINE_HYBRID=false`   | Turns hybrid search off                                                                                                             |
| `RAGLINE_RERANK=true`    | Re-scores the 10 best sources before answering (Cohere when `COHERE_API_KEY` is set, otherwise your chat model)                     |
| `RAGLINE_ADMIN_PASSWORD` | Without login: only you can add and delete documents. See [Deploy](/app/deploy)                                                     |
| `RAGLINE_READ_ONLY=true` | Without login: hides upload and delete, for demos                                                                                   |
| `RAGLINE_TRACE`          | `false`: no trace line per question. `true`: keep them in production, where they are off by default (they contain users' questions) |

## Limitations

- **Files:** PDF, Word (.docx), HTML, CSV, Markdown and text. No scanned PDFs (no OCR), old .doc files or .xlsx. Up to 20 MB per file, and 4.5 MB per upload on Vercel.
- **MongoDB Atlas free cluster (M0):** it allows 3 search indexes in total, and hybrid search uses 2 per app. One app with hybrid search fits on a free cluster; set `RAGLINE_HYBRID=false` to fit up to three, or use a paid cluster.
- **Keyword search** is set up for English. Other languages need one setting in `lib/rag.ts`. Search by meaning works in any language.
- **Chat history** is saved in the browser without login, so it doesn't follow users across devices. With login, it's saved in your database.
- **Ollama** runs locally: it can't be deployed to Vercel or other serverless hosts.
- **In-memory** storage resets on restart: use PostgreSQL or MongoDB for anything real.

The generated README lists every limit and how to work around it.
