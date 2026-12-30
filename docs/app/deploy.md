# Deploy

The generated app is a standard Next.js app: it runs on Vercel, Netlify, Railway, Render, Fly.io, or your own server with `npm run build && npm start`.

## Before you deploy

**Use a real database.** The in-memory store forgets everything on restart, and serverless hosts restart often. Use PostgreSQL (Supabase, Neon, RDS...) or MongoDB Atlas.

**Use a cloud model on serverless hosts.** Ollama runs as a program on a machine, so it can't run on Vercel or similar hosts. It works on a server you control.

**Decide who can change the documents.**

| Your app                             | Do this                                                            |
| ------------------------------------ | ------------------------------------------------------------------ |
| Each user has their own documents    | Create the app with `--auth`. See [Login and accounts](/app/login) |
| Visitors ask, only you add documents | Set `RAGLINE_ADMIN_PASSWORD` (12 characters or more)               |
| A demo where nobody changes anything | Set `RAGLINE_READ_ONLY=true`                                       |

Without any of these, anyone who can open the app can upload and delete documents.

With `RAGLINE_ADMIN_PASSWORD`, visitors can ask questions, and you click **Manage documents** in the sidebar and enter the password to add and delete documents. Your browser stays unlocked for 30 days, or until you click **Lock document management**. 10 wrong passwords in 10 minutes block further tries for a while.

**With login,** also set up [emails](/app/login#emails), [`ALLOWED_EMAILS`](/app/login#choose-who-can-sign-up) and `BETTER_AUTH_URL` (your site's address).

**Costs.** Every question costs API credits with a cloud model. The app allows 60 questions per minute per server (`limits` in `lib/rag.ts`).

## Vercel

1. Push the app to a GitHub repository and import it in Vercel.
2. Add the variables from `.env.local` in **Project Settings > Environment Variables**.
3. Deploy.

A request on Vercel can't be larger than 4.5 MB, so bigger files can't be uploaded from the app. Add them from a script instead:

```ts
// scripts/ingest.ts
import { buildRag } from "../lib/rag";

const result = await buildRag().ingest("./big-files");
console.log(result);
```

Run it on your machine with the production database variables set, for example `npx tsx --env-file=.env.local scripts/ingest.ts`. With login, pass the user's id, `buildRag(userId)`, so the files land in that user's knowledge base.

## Database access

- **MongoDB Atlas** only accepts connections from the IP addresses in its **Network Access** list. Add your server's address. Vercel uses changing addresses: see Atlas's guide for Vercel, or its integration.
- **PostgreSQL** needs the pgvector extension. Ragline turns it on for you; Supabase and Neon include it. On Supabase, use the **Session pooler** connection string.

## Security headers

The app sends `Strict-Transport-Security`, a `Content-Security-Policy` that blocks framing, and checks the size of every upload before reading it. Uploads are limited to 10 files per request and 20 MB per file (`MAX_FILES` and `MAX_BYTES` in `app/api/documents/route.ts`).
