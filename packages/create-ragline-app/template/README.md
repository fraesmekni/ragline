# {{title}}

A "chat with your documents" app: upload PDFs, Markdown or text files, then ask questions and get answers with sources you can check. Built with [Next.js](https://nextjs.org) and [Ragline](https://github.com/fraesmekni/ragline).

**Setup:** {{model}} · {{store}}

## Get started

{{steps}}

The app starts with three sample documents from a fictional outdoor shop (in `docs/`), so you can try it right away. Delete them in the sidebar once you've added your own.

## How it works

| File                         | What it does                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `lib/rag.ts`                 | Your AI model and database. The only file that knows about them.                                              |
| `lib/server.ts`              | Creates the pipeline once, adds the sample docs to an empty knowledge base, turns errors into clear messages. |
| `app/api/chat/route.ts`      | Answers a question as a stream: sources first, then the answer token by token.                                |
| `app/api/documents/route.ts` | Lists, uploads (PDF, Markdown, text, up to 20 MB) and deletes documents.                                      |
| `components/`                | The chat interface. Colors and spacing are in `app/globals.css`.                                              |

- **Hybrid search:** keyword search runs next to the vector search, so exact codes and names are found. Turn it off with `RAGLINE_HYBRID=false`.
- **Follow-up questions:** the conversation is sent with each question, so "how much is it?" works.
- **Chat history:** chats are saved in the browser (`localStorage`), listed in the sidebar by date. Nothing is stored on the server, so each visitor only sees their own chats.
- **Citations:** answers cite their sources as [1], [2]. Click one to read the passage.

## Change the model or the database

Edit `lib/rag.ts`. For example, to move from memory to PostgreSQL (Supabase, Neon...):

```bash
npm install pg
```

```ts
import { postgresStore } from "@faresmekni/ragline/postgres";

store: postgresStore({ connectionString: process.env.DATABASE_URL }),
```

Then add `DATABASE_URL` to `.env.local` and to `requiredEnv`. See the [Ragline docs](https://github.com/fraesmekni/ragline#readme) for every model and store.

## Before you deploy

This app has **no login**: anyone who can open it can upload and delete documents, and every question costs API credits.

- For a public demo, set `RAGLINE_READ_ONLY=true` to hide upload and delete.
- For real users, add authentication (for example [Auth.js](https://authjs.dev) or [Clerk](https://clerk.com)), and give each customer their own knowledge base with Ragline's `tenantId`.
- Use PostgreSQL or MongoDB: the in-memory store forgets everything on restart, and serverless hosts restart often.
- Questions are limited to 60 per minute per server (`limits` in `lib/rag.ts`).

On Vercel, add the variables from `.env.local` in **Project Settings > Environment Variables**.
