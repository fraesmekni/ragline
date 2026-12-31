/** The Ragline version generated apps depend on. */
export const RAGLINE_VERSION = "^0.6.0";

/** Exact versions, so every generated app installs the same, tested set. */
/** @type {Record<string, string>} */
export const VERSIONS = {
  next: "16.5.2",
  react: "19.3.1",
  "react-dom": "19.3.1",
  unpdf: "3.1.0",
  pg: "8.23.1",
  mongodb: "7.10.1",
  ai: "7.1.20",
  "@ai-sdk/anthropic": "4.0.128",
  "@ai-sdk/google": "4.0.148",
  zod: "4.6.7",
  typescript: "5.9.3",
  "@types/node": "22.20.8",
  "@types/react": "19.3.4",
  "@types/react-dom": "19.3.0",
  "@types/pg": "8.23.1",
  "better-auth": "1.7.32",
};

/**
 * @typedef {object} ModelChoice
 * @property {string} label
 * @property {string} hint
 * @property {string} display
 * @property {string[]} env
 * @property {string[]} deps
 * @property {string[]} imports
 * @property {string} embedder
 * @property {string} llm
 * @property {{ minScore: number, maxScoreGap: number } | null} tuning
 * @property {{ embedBatchSize: number, embedConcurrency: number }} [batching]
 * @property {string} prices The `prices` option, in US dollars per million tokens,
 *   or a comment line when the prices are for the user to fill in.
 */

/**
 * @typedef {object} StoreChoice
 * @property {string} label
 * @property {string} hint
 * @property {string} display
 * @property {string[]} env
 * @property {string[]} deps
 * @property {string[]} imports
 * @property {string} code
 */

/**
 * The AI models. `minScore` and `maxScoreGap` hide weak sources; every
 * embedding model scores differently, so they are set per embedder.
 */
/** @type {Record<string, ModelChoice>} */
export const MODELS = {
  openai: {
    label: "OpenAI",
    hint: "gpt-4o-mini, text-embedding-3-small",
    display: "OpenAI · gpt-4o-mini",
    env: ["OPENAI_API_KEY"],
    deps: [],
    imports: ['import { openAI } from "@faresmekni/ragline/openai";'],
    embedder: 'openAI.embedder("text-embedding-3-small")',
    llm: 'openAI.chat("gpt-4o-mini", { maxOutputTokens: 800 })',
    tuning: { minScore: 0.72, maxScoreGap: 0.08 },
    prices: "prices: { embedding: 0.02, input: 0.15, output: 0.6 },",
  },
  anthropic: {
    label: "Claude (Anthropic)",
    hint: "claude-haiku-5-5, with OpenAI embeddings",
    display: "Claude · claude-haiku-5-5",
    env: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"],
    deps: ["ai", "@ai-sdk/anthropic", "zod"],
    imports: [
      'import { anthropic } from "@ai-sdk/anthropic";',
      'import { aiSdk } from "@faresmekni/ragline/ai-sdk";',
      'import { openAI } from "@faresmekni/ragline/openai";',
    ],
    // Anthropic has no embedding model: search uses OpenAI's.
    embedder: 'openAI.embedder("text-embedding-3-small")',
    llm: 'aiSdk.chat(anthropic("claude-haiku-5-5"), { maxOutputTokens: 800 })',
    tuning: { minScore: 0.72, maxScoreGap: 0.08 },
    prices: "// prices: { embedding: 0.02, input: ..., output: ... },",
  },
  google: {
    label: "Gemini (Google)",
    hint: "gemini-3.5-flash, gemini-embedding-001",
    display: "Gemini · gemini-3.5-flash",
    env: ["GOOGLE_GENERATIVE_AI_API_KEY"],
    deps: ["ai", "@ai-sdk/google", "zod"],
    imports: [
      'import { google } from "@ai-sdk/google";',
      'import { aiSdk } from "@faresmekni/ragline/ai-sdk";',
    ],
    embedder: 'aiSdk.embedder(google.embedding("gemini-embedding-001"))',
    llm: 'aiSdk.chat(google("gemini-3.5-flash"), { maxOutputTokens: 800 })',
    tuning: null,
    prices: "// prices: { embedding: ..., input: ..., output: ... },",
  },
  ollama: {
    label: "Ollama (local, free)",
    hint: "llama3.2, nomic-embed-text, no API key",
    display: "Ollama · llama3.2 (local)",
    env: [],
    deps: [],
    imports: ['import { ollama } from "@faresmekni/ragline/ollama";'],
    embedder: 'ollama.embedder("nomic-embed-text")',
    // Room for the sources and the conversation: Ollama cuts longer prompts.
    llm: 'ollama.chat("llama3.2", { maxOutputTokens: 800, contextLength: 8192 })',
    tuning: null,
    prices: "prices: {},",
    // A local model runs on your own machine: small batches, one at a time.
    batching: { embedBatchSize: 8, embedConcurrency: 1 },
  },
};

/**
 * Where the documents and their embeddings are stored.
 * @type {Record<string, StoreChoice>}
 */
export const STORES = {
  memory: {
    label: "In memory",
    hint: "no database, to try it out: resets on restart",
    display: "In memory",
    env: [],
    deps: [],
    imports: ['import { memoryStore } from "@faresmekni/ragline/memory";'],
    code: "memoryStore()",
  },
  postgres: {
    label: "PostgreSQL",
    hint: "Supabase, Neon, RDS or your own, with pgvector",
    display: "PostgreSQL",
    env: ["DATABASE_URL"],
    deps: ["pg"],
    imports: ['import { postgresStore } from "@faresmekni/ragline/postgres";'],
    code: "postgresStore({ connectionString: process.env.DATABASE_URL })",
  },
  mongodb: {
    label: "MongoDB Atlas",
    hint: "Atlas Vector Search and Atlas Search",
    display: "MongoDB Atlas",
    env: ["MONGODB_URI"],
    deps: ["mongodb"],
    imports: ['import { mongoStore } from "@faresmekni/ragline/mongodb";'],
    code: 'mongoStore({ uri: process.env.MONGODB_URI, collection: "knowledge" })',
  },
};

/** Where to find each key, shown in .env.example. */
/** @type {Record<string, string>} */
export const ENV_HELP = {
  BETTER_AUTH_SECRET:
    "Signs login sessions. Generated for you: keep it secret, and set BETTER_AUTH_URL to your site's address in production.",
  OPENAI_API_KEY: "https://platform.openai.com/api-keys",
  ANTHROPIC_API_KEY: "https://console.anthropic.com/settings/keys",
  GOOGLE_GENERATIVE_AI_API_KEY: "https://aistudio.google.com/apikey",
  DATABASE_URL:
    "postgresql://user:password@host:5432/postgres (on Supabase: Connect > Session pooler)",
  MONGODB_URI:
    "mongodb+srv://user:password@cluster.mongodb.net/ (Atlas > Connect > Drivers)",
};
