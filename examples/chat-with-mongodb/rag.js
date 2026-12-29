import "./env.js";
import { createRAG } from "@faresmekni/ragline";
import { mongoStore } from "@faresmekni/ragline/mongodb";
import { ollama } from "@faresmekni/ragline/ollama";
import { openAI } from "@faresmekni/ragline/openai";

export const DB_NAME = "ragline_demo";

// OpenAI by default. Set RAG_PROVIDER=ollama to run free local models instead,
// with no API key (see the README).
export const PROVIDER = process.env.RAG_PROVIDER === "ollama" ? "ollama" : "openai";

// Functions, so only the chosen provider is set up (OpenAI needs its key).
const providers = {
  openai: () => ({
    embedder: openAI.embedder("text-embedding-3-small"),
    llm: openAI.chat("gpt-4o-mini", { maxOutputTokens: 600 }),
    // Hide loosely related sources. Scores go from 0 to 1; these values were
    // tuned on this demo's data with `pnpm scores "a question"`.
    minScore: 0.72, // below this, a source is too weak to show
    maxScoreGap: 0.08, // or when it is this far below the best match
    embedBatchSize: 96,
    embedConcurrency: 4,
  }),
  ollama: () => ({
    embedder: ollama.embedder("nomic-embed-text"),
    // Room for the sources and the conversation: Ollama cuts longer prompts.
    llm: ollama.chat("llama3.2", { maxOutputTokens: 600, contextLength: 8192 }),
    // Every embedding model scores differently: tune these with `pnpm scores`.
    minScore: 0,
    maxScoreGap: 1,
    // A local model runs on your own machine: small batches, one at a time.
    embedBatchSize: 8,
    embedConcurrency: 1,
  }),
};
const { embedder, llm, minScore, maxScoreGap, embedBatchSize, embedConcurrency } =
  providers[PROVIDER]();

// The whole RAG setup. Everything else in this example is plain Express.
export const rag = createRAG({
  embedder,
  llm,
  store: mongoStore({
    uri: process.env.MONGODB_URI,
    db: DB_NAME,
    // Each embedding model has its own vector size, so each gets its own collection.
    collection: PROVIDER === "ollama" ? "knowledge_ollama" : "knowledge",
  }),
  minScore,
  maxScoreGap,
  embedBatchSize,
  embedConcurrency,
  limits: { maxQueriesPerMinute: 60, maxQuestionLength: 1000 },
});
