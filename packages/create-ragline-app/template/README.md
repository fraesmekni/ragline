# {{title}}

A "chat with your documents" app: upload PDF, Word, HTML, CSV, Markdown or text files, then ask questions and get answers with sources you can check. Built with [Next.js](https://nextjs.org) and [Ragline](https://github.com/fraesmekni/ragline).

**Setup:** {{model}} · {{store}}

## Get started

{{steps}}

The app starts with three sample documents from a fictional outdoor shop (in `docs/`), so you can try it right away. Delete them in the sidebar once you've added your own.

## Use the app

1. **Add documents.** Drag files onto the sidebar, or click **Add documents**. PDF, Word (.docx), HTML, CSV, Markdown and text files work. Uploading a file with the same name again replaces the old version.
2. **Ask a question.** The sources are found first, then the answer is written word by word. Click the stop button to cut it short.
3. **Check the sources.** Answers cite their sources as [1], [2]. Click a number or a source card to read the passage, with its page number for PDFs and its row for CSV files. **exact match** means the passage contains the exact words you typed, such as a product code.
4. **Ask follow-ups.** "How much is it?" works: the app knows what "it" refers to.
5. **Find earlier chats.** **New chat** starts over. Earlier chats are listed in the sidebar by date: click one to reopen it, or click the trash icon twice to delete it.

Under each answer you can copy it or ask again. The buttons at the bottom of the sidebar switch between light, dark and your system's theme.

## How it works

| File                         | What it does                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `lib/rag.ts`                 | Your AI model and database. The only file that knows about them.                                              |
| `lib/server.ts`              | Creates the pipeline once, adds the sample docs to an empty knowledge base, turns errors into clear messages. |
| `app/api/chat/route.ts`      | Answers a question as a stream: sources first, then the answer token by token.                                |
| `app/api/documents/route.ts` | Lists, uploads (PDF, Word, HTML, CSV, text, up to 20 MB) and deletes them.                                    |
| `components/`                | The chat interface. Colors and spacing are in `app/globals.css`.                                              |

- **Hybrid search:** keyword search runs next to the vector search, so exact codes and names are found. Turn it off with `RAGLINE_HYBRID=false`.
- **Reranking (optional):** set `RAGLINE_RERANK=true` to re-score the 10 best sources before answering, for more accurate answers. It uses Cohere when `COHERE_API_KEY` is set, otherwise your chat model: one short extra call per source, so answers start a little later (and cost a little more with a cloud model). The sidebar shows **reranked** when it's on.
- **Follow-up questions:** the conversation is sent with each question, so "how much is it?" works.
- **Chat history:** chats are saved in the browser (`localStorage`), listed in the sidebar by date. Nothing is stored on the server, so each visitor only sees their own chats.
- **Citations:** answers cite their sources as [1], [2]. Click one to read the passage.

## Good to know

**Documents**

- PDF, Word (.docx), HTML, CSV, Markdown and plain text. Old Word files (.doc), Excel files (.xlsx: save them as CSV) and images are not supported.
- Each CSV row becomes its own passage, with the column names, so answers can cite the row.
- Scanned PDFs (pictures of pages, with no text inside) are refused: there is no text recognition (OCR).
- Up to 10 files per upload and 20 MB per file (`MAX_FILES` and `MAX_BYTES` in `app/api/documents/route.ts`). On Vercel, a request can't be larger than 4.5 MB: add bigger files from a script with `rag.ingest("./folder")`.
- The sample documents are added only when the knowledge base is empty at the first start.

**Answers and search**

- Answers come only from your documents. When nothing relevant is found, the app says it doesn't know. It can still make mistakes, which is why every answer shows its sources.
- Keyword search (the "exact match" part of hybrid search) is set up for English. For documents in another language, set `textSearchLanguage: "french"` (PostgreSQL) or `textAnalyzer: "lucene.french"` (MongoDB) in `lib/rag.ts`. Search by meaning works in any language.
- Keyword search only returns passages that contain every word of the question. It finds codes and names; for longer questions, search by meaning does the work.
- Vectors from different embedding models can't be mixed. If you change the embedding model, empty the knowledge base and add your documents again.

**Chat history**

- Chats are saved in this browser only. They don't follow you to another device or browser, and clearing the browser's data deletes them. The app keeps the last 50 chats, with up to 100 messages each.
- The AI sees the recent messages of the open chat, not your other chats.

**AI models**

- Claude has no embedding model, so the Claude setup also needs an OpenAI key, for embeddings only.
- Gemini needs Node 22 or later.
- Ollama runs on your own computer: free and private, but it can't run on Vercel or other serverless hosts, and it is slow without a graphics card. The small default model gives simpler answers than cloud models.
- With a cloud model, every question costs API credits. The app allows up to 60 questions per minute per server.

**Databases**

- **In memory** forgets everything when the server restarts. It's for trying the app out.
- **MongoDB Atlas, free cluster (M0):** a free cluster allows **3 search indexes in total**. With hybrid search, this app uses 2 per collection (one for meaning, one for keywords); without it, 1. So a free cluster fits one app with hybrid search, or up to three with `RAGLINE_HYBRID=false`. If you see "reached its search index limit":
  - delete search indexes you no longer use, in your cluster's Atlas Search page. A deleted index can take a few minutes to free its place;
  - or set `RAGLINE_HYBRID=false` in `.env.local`;
  - or move to a paid cluster, which allows more indexes.
- **MongoDB Atlas** also only accepts connections from the IP addresses in its access list (**Network Access** in Atlas). Add your server's address before you deploy.
- **PostgreSQL** needs the pgvector extension. Ragline turns it on for you; Supabase and Neon include it.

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

## What's next

Ragline is young and moving fast. Planned next: better-ranked sources (reranking), answer-quality checks, Word and HTML files, and in this app, login with one knowledge base per user and chat history saved in your database. See the [roadmap](https://github.com/fraesmekni/ragline#whats-next), and [open an issue](https://github.com/fraesmekni/ragline/issues) to ask for what you need.
