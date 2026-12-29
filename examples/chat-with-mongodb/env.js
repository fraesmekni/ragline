// Loads .env from this folder, or from the repository root when run inside
// the Ragline repo. Variables already set in the environment win.
for (const file of [".env", "../../.env"]) {
  try {
    process.loadEnvFile(new URL(file, import.meta.url));
  } catch {
    // file not found: try the next one
  }
}

// Ollama runs locally and needs no API key.
const required =
  process.env.RAG_PROVIDER === "ollama"
    ? ["MONGODB_URI"]
    : ["OPENAI_API_KEY", "MONGODB_URI"];
for (const name of required) {
  if (!process.env[name]) {
    console.error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
}
