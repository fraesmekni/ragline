// A chat API with streamed answers and citations, in plain Express.
import { fileURLToPath } from "node:url";
import express from "express";
import { RaglineError } from "@faresmekni/ragline";
import { PROVIDER, rag } from "./rag.js";

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set({
    "Content-Security-Policy": "default-src 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  next();
});
app.use(express.json({ limit: "64kb" }));
app.use(express.static(fileURLToPath(new URL("./public", import.meta.url))));

/** Server-sent event: one named event with a JSON payload. */
function send(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Only what the page shows: never the embedding or internal ids. */
function publicSource(s, i) {
  return {
    n: i + 1,
    title: s.metadata?.title ?? s.docId,
    docId: s.docId,
    page: s.metadata?.page,
    snippet: s.text.slice(0, 220),
  };
}

app.post("/api/chat", async (req, res) => {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question) return res.status(400).json({ error: "Ask a question." });
  // The conversation so far, so follow-ups like "how much is it?" work.
  // Ragline validates it and keeps only the most recent messages.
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
    if (err instanceof Error && /history/.test(err.message)) {
      return res.status(400).json({ error: "Invalid conversation history." });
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

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "localhost";
app.listen(port, host, () => {
  console.log(`Chat with your MongoDB data at http://${host}:${port} (${PROVIDER})`);
});
