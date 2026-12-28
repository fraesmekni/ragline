// Loads .env from this folder, or from the repository root when run inside
// the Ragline repo. Variables already set in the environment win.
for (const file of [".env", "../../.env"]) {
  try {
    process.loadEnvFile(new URL(file, import.meta.url));
  } catch {
    // file not found: try the next one
  }
}

for (const name of ["OPENAI_API_KEY", "MONGODB_URI"]) {
  if (!process.env[name]) {
    console.error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
}
