# Chat API with Next.js

A route handler for the App Router that streams the sources, then the answer, as one JSON object per line.

::: tip Want the whole app?
`npx create-ragline-app@latest` generates this and the chat interface, upload, citations and optional login. See [create-ragline-app](/app/).
:::

```bash
npm install @faresmekni/ragline pg
```

## The pipeline

Create it once per server, not on every request:

```ts
// lib/rag.ts
import { createRAG } from "@faresmekni/ragline";
import { openAI } from "@faresmekni/ragline/openai";
import { postgresStore } from "@faresmekni/ragline/postgres";

export const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store: postgresStore({ connectionString: process.env.DATABASE_URL }),
  llm: openAI.chat("gpt-4o-mini"),
  hybrid: true,
  limits: { maxQueriesPerMinute: 60 },
});
```

## The route

```ts
// app/api/chat/route.ts
import { RaglineError } from "@faresmekni/ragline";
import { rag } from "@/lib/rag";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) return Response.json({ error: "Ask a question." }, { status: 400 });
  const history = Array.isArray(body?.history) ? body.history : [];

  let answer;
  try {
    answer = await rag.query(question, { stream: true, history });
  } catch (err) {
    if (err instanceof RaglineError && err.code === "RATE_LIMITED") {
      return Response.json({ error: "Too many questions." }, { status: 429 });
    }
    if (err instanceof RaglineError && err.code === "LIMIT_EXCEEDED") {
      return Response.json({ error: "That question is too long." }, { status: 400 });
    }
    throw err;
  }

  const sources = answer.sources.map((s, i) => ({
    n: i + 1,
    title: s.metadata?.title ?? s.docId,
    page: s.metadata?.page,
    snippet: s.text.slice(0, 220),
  }));

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) =>
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      send({ type: "sources", sources });
      try {
        for await (const token of answer.textStream) {
          if (request.signal.aborted) break; // the user left: stop paying for tokens
          send({ type: "token", token });
        }
        send({ type: "done" });
      } catch {
        send({ type: "error", error: "The answer was interrupted." });
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}
```

`runtime = "nodejs"` matters: the Postgres and MongoDB drivers don't run on the Edge runtime.

## Reading it in the browser

```ts
async function ask(question: string, onToken: (t: string) => void) {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question }),
  });
  if (!res.ok || !res.body) throw new Error((await res.json()).error);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!; // keep the unfinished line
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.type === "sources") showSources(event.sources);
      if (event.type === "token") onToken(event.token);
    }
  }
}
```

## Uploads

Ingest form uploads straight from memory. Check the size before reading the body:

```ts
// app/api/documents/route.ts
export async function POST(request: Request) {
  const size = Number(request.headers.get("content-length") ?? 0);
  if (size > 20 * 1024 * 1024)
    return Response.json({ error: "Too large." }, { status: 413 });

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File))
    return Response.json({ error: "No file." }, { status: 400 });

  const result = await rag.ingest({
    bytes: await file.arrayBuffer(),
    filename: file.name,
  });
  return Response.json(result);
}
```

On Vercel, a request can't be larger than 4.5 MB.
