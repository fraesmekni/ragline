# Chat API with Express

A chat endpoint that streams the answer with server-sent events: the sources first, then the answer token by token. It handles follow-up questions, limits and users who leave mid-answer.

```bash
npm install express @faresmekni/ragline pg
```

## The pipeline

```js
// rag.js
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

Add your documents once, from a script: `await rag.ingest("./docs")`.

## The endpoint

```js
// server.js
import express from "express";
import { RaglineError } from "@faresmekni/ragline";
import { rag } from "./rag.js";

const app = express();
app.use(express.json({ limit: "64kb" }));

/** Server-sent event: one named event with a JSON payload. */
function send(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Only what the page shows: never the embedding or internal ids. */
function publicSource(s, i) {
  return {
    n: i + 1,
    title: s.metadata?.title ?? s.docId,
    page: s.metadata?.page,
    snippet: s.text.slice(0, 220),
  };
}

app.post("/api/chat", async (req, res) => {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question) return res.status(400).json({ error: "Ask a question." });
  // The conversation so far, so follow-ups like "how much is it?" work.
  const history = Array.isArray(req.body?.history) ? req.body.history : [];

  let answer;
  try {
    answer = await rag.query(question, { stream: true, history });
  } catch (err) {
    if (err instanceof RaglineError && err.code === "RATE_LIMITED") {
      return res
        .status(429)
        .json({ error: "Too many questions. Wait a minute and try again." });
    }
    if (err instanceof RaglineError && err.code === "LIMIT_EXCEEDED") {
      return res.status(400).json({ error: "That question is too long." });
    }
    console.error(err);
    return res.status(500).json({ error: "Something went wrong." });
  }

  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  res.flushHeaders();

  // Stop generating (and paying for) tokens if the user leaves.
  let closed = false;
  res.on("close", () => {
    closed = true;
  });

  send(res, "sources", answer.sources.map(publicSource));
  try {
    for await (const token of answer.textStream) {
      if (closed) break;
      send(res, "token", token);
    }
    send(res, "done", {});
  } catch (err) {
    console.error(err);
    send(res, "error", { error: "The answer was interrupted." });
  }
  res.end();
});

app.listen(3000);
```

## Try it

```bash
curl -N -X POST http://localhost:3000/api/chat \
  -H "content-type: application/json" \
  -d '{"question":"What is the refund policy?"}'
```

```text
event: sources
data: [{"n":1,"title":"Returns","snippet":"You can return any item within 30 days..."}]

event: token
data: "You"

event: token
data: " can"
...
event: done
data: {}
```

## Before you deploy

Put the route behind your login, and give each customer their own `tenantId`. See [Multi-tenant apps](/guide/multi-tenant).

A complete version with a chat page is in the repository: [examples/chat-with-mongodb](https://github.com/fraesmekni/ragline/tree/main/examples/chat-with-mongodb).
