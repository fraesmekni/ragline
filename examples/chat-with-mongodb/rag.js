import "./env.js";
import { createRAG } from "ragline";
import { mongoStore } from "ragline/mongodb";
import { openAI } from "ragline/openai";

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
  limits: { maxQueriesPerMinute: 60, maxQuestionLength: 1000 },
});
