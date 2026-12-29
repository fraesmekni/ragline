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
  // Hide sources that are only loosely related to the question (scores go from 0 to 1).
  minScore: 0.7,
  limits: { maxQueriesPerMinute: 60, maxQuestionLength: 1000 },
});
