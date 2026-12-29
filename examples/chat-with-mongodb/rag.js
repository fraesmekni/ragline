import "./env.js";
import { createRAG } from "@faresmekni/ragline";
import { mongoStore } from "@faresmekni/ragline/mongodb";
import { openAI } from "@faresmekni/ragline/openai";

export const DB_NAME = "ragline_demo";

// The whole RAG setup. Everything else in this example is plain Express.
export const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store: mongoStore({
    uri: process.env.MONGODB_URI,
    db: DB_NAME,
    collection: "knowledge",
  }),
  llm: openAI.chat("gpt-4o-mini", { maxOutputTokens: 600 }),
  // Hide loosely related sources. Scores go from 0 to 1; these values were
  // tuned on this demo's data with `pnpm scores "a question"`.
  minScore: 0.72, // below this, a source is too weak to show
  maxScoreGap: 0.08, // or when it is this far below the best match
  limits: { maxQueriesPerMinute: 60, maxQuestionLength: 1000 },
});
