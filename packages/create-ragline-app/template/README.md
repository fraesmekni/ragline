# {{title}}

A "chat with your documents" app: upload PDF, Word, HTML, CSV, Markdown or text files, then ask questions and get answers with sources you can check. Built with [Next.js](https://nextjs.org) and [Ragline](https://github.com/fraesmekni/ragline).

**Setup:** {{model}} · {{store}}

## Get started

{{steps}}

<!-- no-auth -->

The app starts with three sample documents from a fictional outdoor shop (in `docs/`), so you can try it right away. Delete them in the sidebar once you've added your own.
<!-- /no-auth -->
<!-- auth -->

Open the app and create an account with your email and a password (8 characters or more). Each account has its own documents and its own chats: nobody else sees them. The tables (or collections) for accounts and chats are created at the first start.

### Sign in with Google or GitHub (optional)

The buttons appear on the sign-in page once both keys of a provider are in `.env.local`:

- **Google:** in [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an OAuth client (Web application) with the redirect URI `http://localhost:3000/api/auth/callback/google`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- **GitHub:** in [GitHub > Settings > Developer settings > OAuth Apps](https://github.com/settings/developers), create an app with the callback URL `http://localhost:3000/api/auth/callback/github`. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

Once deployed, add the same URLs with your site's address, and set `BETTER_AUTH_URL` to that address.

### Send emails (recommended before you deploy)

Without emails, anyone can create an account with any address, and a forgotten password can't be reset. With [Resend](https://resend.com) (free for 3,000 emails a month), set in `.env.local`:

```bash
RESEND_API_KEY=re_...
EMAIL_FROM=Your App <hello@your-domain.com>   # a domain you verified in Resend
BETTER_AUTH_URL=http://localhost:3000         # your site's address once deployed
```

Then:

- a new account works once its email is confirmed, from a link sent to it;
- **Forgot password?** appears on the sign-in page. Changing the password signs the account out everywhere;
- signing up with an email that already has an account answers like a new sign-up, so nobody can find out who has an account. The owner gets an email instead.

To use another email provider, change `sendEmail` in `lib/email.ts`.
<!-- /auth -->

## Use the app

<!-- auth -->

Sign in first. Your name and email are at the bottom of the sidebar, next to the sign-out button.

<!-- /auth -->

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
| `lib/trace.ts`               | Prints one line per question in the terminal: time, sources, tokens and cost.                                 |
| `app/api/chat/route.ts`      | Answers a question as a stream: sources first, then the answer token by token.                                |
| `app/api/documents/route.ts` | Lists, uploads (PDF, Word, HTML, CSV, text, up to 20 MB) and deletes them.                                    |
| `components/`                | The chat interface. Colors and spacing are in `app/globals.css`.                                              |

<!-- auth -->

Login adds:

- `lib/auth.ts` and `lib/auth-options.ts`: login with [Better Auth](https://www.better-auth.com), by email and password, Google or GitHub.
- `lib/user.ts`: who is signed in. Each user's documents are kept apart with Ragline's `tenantId`.
- `lib/chats.ts` and `app/api/chats/`: each user's chats, saved in your database.
- `app/login/page.tsx` and `components/LoginForm.tsx`: the sign-in page.

<!-- /auth -->

- **Hybrid search:** keyword search runs next to the vector search, so exact codes and names are found. Turn it off with `RAGLINE_HYBRID=false`.
- **Reranking (optional):** set `RAGLINE_RERANK=true` to re-score the 10 best sources before answering, for more accurate answers. It uses Cohere when `COHERE_API_KEY` is set, otherwise your chat model: one short extra call per source, so answers start a little later (and cost a little more with a cloud model). The sidebar shows **reranked** when it's on.
- **Follow-up questions:** the conversation is sent with each question, so "how much is it?" works.
- **A trace line per question:** in development, the terminal shows how long each question took and which step was slow, the sources, the tokens and the cost:

  ```text
  [ragline] query "How long do refunds take?" 1.85 s (embed 98 ms, search 3 ms, answer 1.45 s) · 2 sources · 326 tokens · $0.000058
  ```

  The cost uses the `prices` in `lib/rag.ts`: check them against your provider's pricing page. The lines contain your users' questions, so they're off in production unless you set `RAGLINE_TRACE=true`; `RAGLINE_TRACE=false` turns them off everywhere.

<!-- no-auth -->

- **Chat history:** chats are saved in the browser (`localStorage`), listed in the sidebar by date. Nothing is stored on the server, so each visitor only sees their own chats.

<!-- /no-auth -->
<!-- auth -->

- **Login:** pages and API routes check the session. Documents are stored with the user's id (`tenantId`), so searches only see that user's documents.
- **Chat history:** chats are saved in your database (`app_chats`), so they follow you to any device.

<!-- /auth -->

- **Citations:** answers cite their sources as [1], [2]. Click one to read the passage.

## Good to know

**Documents**

- PDF, Word (.docx), HTML, CSV, Markdown and plain text. Old Word files (.doc), Excel files (.xlsx: save them as CSV) and images are not supported.
- Each CSV row becomes its own passage, with the column names, so answers can cite the row.
- Scanned PDFs (pictures of pages, with no text inside) are refused: there is no text recognition (OCR).
- Up to 10 files per upload and 20 MB per file (`MAX_FILES` and `MAX_BYTES` in `app/api/documents/route.ts`). On Vercel, a request can't be larger than 4.5 MB: add bigger files from a script with `rag.ingest("./folder")`.

<!-- no-auth -->

- The sample documents are added only when the knowledge base is empty at the first start.

<!-- /no-auth -->

**Answers and search**

- Answers come only from your documents. When nothing relevant is found, the app says it doesn't know. It can still make mistakes, which is why every answer shows its sources.
- Keyword search (the "exact match" part of hybrid search) is set up for English. For documents in another language, set `textSearchLanguage: "french"` (PostgreSQL) or `textAnalyzer: "lucene.french"` (MongoDB) in `lib/rag.ts`. Search by meaning works in any language.
- Keyword search only returns passages that contain every word of the question. It finds codes and names; for longer questions, search by meaning does the work.
- Vectors from different embedding models can't be mixed. If you change the embedding model, empty the knowledge base and add your documents again.

**Chat history**

<!-- no-auth -->

- Chats are saved in this browser only. They don't follow you to another device or browser, and clearing the browser's data deletes them. The app keeps the last 50 chats, with up to 100 messages each.

<!-- /no-auth -->
<!-- auth -->

- Chats are saved in your database, per account. The app shows the last 50 chats, with up to 100 messages each.

<!-- /auth -->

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

Then add `DATABASE_URL` to `.env.local` and to `requiredEnv`. See the [Ragline docs](https://fraesmekni.github.io/ragline/guide/models) for every model and store.

## Before you deploy

<!-- no-auth -->

This app has **no login**: anyone who can open it can upload and delete documents, and every question costs API credits.

- For a public assistant over your documents, set `RAGLINE_ADMIN_PASSWORD` (12 characters or more): visitors can ask questions, and only you can add and delete documents, after clicking **Manage documents** in the sidebar and entering the password. Your browser stays unlocked for 30 days, or until you click **Lock document management**.
- For a demo where nobody can change the documents, set `RAGLINE_READ_ONLY=true` to hide upload and delete.
- For real users, create the app again with login (`npx create-ragline-app --auth`): accounts, one knowledge base per user and chats saved in your database.
- Use PostgreSQL or MongoDB: the in-memory store forgets everything on restart, and serverless hosts restart often.
- Questions are limited to 60 per minute per server (`limits` in `lib/rag.ts`).

<!-- /no-auth -->
<!-- auth -->

- Set up [emails](#send-emails-recommended-before-you-deploy), so accounts prove they own their address and forgotten passwords can be reset.
- Anyone can create an account, and every question costs API credits. To choose who can sign up, set `ALLOWED_EMAILS` in `.env.local`: exact addresses (`ada@example.com`) or a domain (`@example.com`). A domain admits Google and GitHub sign-ins, whose emails are verified, and email-and-password sign-ups once emails are on.
- Sign-in is protected against password guessing: 3 tries per 10 seconds per IP address, and 10 wrong passwords lock an email for 15 minutes. Browsers where the user signed in before count apart, so a stranger's guesses can't lock users out of their own devices. On Vercel and most hosts this works as is. On your own server behind a proxy (nginx, Caddy...), make the proxy set `X-Forwarded-For` to the visitor's address, replacing any value the visitor sent, or the per-IP limit can be bypassed.
- Set `BETTER_AUTH_URL` to your site's address, and keep `BETTER_AUTH_SECRET` secret: changing it signs everyone out.
- Questions are limited to 60 per minute per server (`limits` in `lib/rag.ts`).

<!-- /auth -->

On Vercel, add the variables from `.env.local` in **Project Settings > Environment Variables**.

## What's next

Ragline is young and moving fast. Planned next: observability (the cost, speed and sources of every question) and more file types. See the [roadmap](https://github.com/fraesmekni/ragline#whats-next), and [open an issue](https://github.com/fraesmekni/ragline/issues) to ask for what you need.

New to RAG? The [Learn RAG](https://fraesmekni.github.io/ragline/learn/) course explains how this app finds its answers, with interactive demos. The [docs](https://fraesmekni.github.io/ragline/) cover every option.
