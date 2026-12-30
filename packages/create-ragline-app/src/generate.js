import { cp, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENV_HELP, MODELS, RAGLINE_VERSION, STORES, VERSIONS } from "./choices.js";

export const TEMPLATE_DIR = fileURLToPath(new URL("../template", import.meta.url));

/** Returns why a project name can't be used as an npm package name, or undefined. */
export function validateName(name) {
  if (!name) return "Give your project a name.";
  if (name.length > 214) return "That name is too long.";
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
    return "Use lowercase letters, numbers, dashes, dots or underscores, starting with a letter or number.";
  }
  if (name === "node_modules" || name === "favicon.ico") return "That name is reserved.";
  return undefined;
}

/** "my-rag-app" becomes "My Rag App", for the page title. */
export function toTitle(name) {
  return name
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** The environment variables a setup needs, without duplicates. */
export function requiredEnv(model, store) {
  return [...new Set([...MODELS[model].env, ...STORES[store].env])];
}

function check(model, store) {
  if (!MODELS[model])
    throw new Error(
      `Unknown model "${model}". Choose: ${Object.keys(MODELS).join(", ")}.`,
    );
  if (!STORES[store])
    throw new Error(
      `Unknown store "${store}". Choose: ${Object.keys(STORES).join(", ")}.`,
    );
}

/** lib/rag.ts: the only file that knows which model and database the app uses. */
export function ragFile(model, store) {
  check(model, store);
  const m = MODELS[model];
  const s = STORES[store];
  const options = [
    `    embedder: ${m.embedder},`,
    "    llm,",
    `    store: ${s.code},`,
    "    // Keyword search next to the vector search, for codes and names. RAGLINE_HYBRID=false turns it off.",
    '    hybrid: process.env.RAGLINE_HYBRID !== "false",',
    "    // RAGLINE_RERANK=true re-scores the sources for more accurate answers: with Cohere",
    "    // when COHERE_API_KEY is set, otherwise with your chat model (one short call per source).",
    '    reranker: process.env.RAGLINE_RERANK === "true" ? reranker(llm) : undefined,',
    "    rerankCandidates: 10,",
  ];
  if (m.tuning) {
    options.push(
      "    // Hide weak sources. Scores go from 0 to 1: tune these on your own documents.",
      `    minScore: ${m.tuning.minScore},`,
      `    maxScoreGap: ${m.tuning.maxScoreGap},`,
    );
  }
  if (m.batching) {
    options.push(
      "    // A local model runs on your own machine: small batches, one at a time.",
      `    embedBatchSize: ${m.batching.embedBatchSize},`,
      `    embedConcurrency: ${m.batching.embedConcurrency},`,
    );
  }
  options.push("    limits: { maxQueriesPerMinute: 60, maxQuestionLength: 2000 },");

  return [
    "// Your AI model and your database. This is the only file that knows about them:",
    "// change them here, and the rest of the app keeps working.",
    "// Docs: https://github.com/fraesmekni/ragline#readme",
    'import { createRAG, type LLM } from "@faresmekni/ragline";',
    ...[
      ...m.imports,
      ...s.imports,
      'import { cohereReranker, llmReranker } from "@faresmekni/ragline/rerank";',
    ].sort(),
    "",
    "/** Environment variables this setup needs. The app shows a setup screen until they are set. */",
    `export const requiredEnv: string[] = ${JSON.stringify(requiredEnv(model, store))};`,
    "",
    "/** Shown in the sidebar. */",
    `export const setup = { model: ${JSON.stringify(m.display)}, store: ${JSON.stringify(s.display)} };`,
    "",
    "function reranker(llm: LLM) {",
    "  return process.env.COHERE_API_KEY ? cohereReranker() : llmReranker(llm);",
    "}",
    "",
    "export function buildRag() {",
    `  const llm = ${m.llm};`,
    "  return createRAG({",
    ...options,
    "  });",
    "}",
    "",
  ].join("\n");
}

/** package.json, with only the drivers this setup needs. */
export function packageJson(name, model, store, raglineSpec = RAGLINE_VERSION) {
  check(model, store);
  const pick = (names) => Object.fromEntries(names.sort().map((n) => [n, VERSIONS[n]]));
  const deps = {
    "@faresmekni/ragline": raglineSpec,
    ...pick([
      "next",
      "react",
      "react-dom",
      "unpdf",
      ...MODELS[model].deps,
      ...STORES[store].deps,
    ]),
  };
  const pkg = {
    name,
    version: "0.1.0",
    private: true,
    type: "module",
    scripts: { dev: "next dev", build: "next build", start: "next start" },
    dependencies: Object.fromEntries(
      Object.entries(deps).sort(([a], [b]) => a.localeCompare(b)),
    ),
    devDependencies: pick([
      "@types/node",
      "@types/react",
      "@types/react-dom",
      "typescript",
    ]),
    engines: { node: model === "google" ? ">=22" : ">=20" },
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** .env.example documents every variable; .env.local is the same with empty values. */
export function envFiles(model, store) {
  const lines = [
    "# Secrets for this app. .env.local is gitignored: never commit it.",
    "",
  ];
  for (const key of requiredEnv(model, store)) {
    lines.push(`# ${ENV_HELP[key]}`, `${key}=`, "");
  }
  if (model === "ollama") {
    lines.push(
      "# Where Ollama runs (optional).",
      "# OLLAMA_HOST=http://localhost:11434",
      "",
    );
  }
  lines.push(
    "# Optional:",
    "# RAGLINE_HYBRID=false      # vector search only",
    "# RAGLINE_RERANK=true       # re-score sources for more accurate answers (slower)",
    "# COHERE_API_KEY=           # with RAGLINE_RERANK: rerank with Cohere instead of the chat model",
    "# RAGLINE_READ_ONLY=true    # hide upload and delete, e.g. for a public demo",
    "",
  );
  const example = lines.join("\n");
  return { example, local: example };
}

/** Next steps, as shown at the end of the CLI and in the generated README. */
export function setupSteps(model, store) {
  const steps = [];
  const env = requiredEnv(model, store);
  if (env.length > 0) steps.push(`Add ${env.join(", ")} to .env.local`);
  if (model === "ollama")
    steps.push("Pull the models: ollama pull llama3.2 && ollama pull nomic-embed-text");
  return steps;
}

async function isEmptyDir(dir) {
  try {
    const entries = await readdir(dir);
    return entries.filter((e) => e !== ".git" && e !== ".DS_Store").length === 0;
  } catch (err) {
    if (err.code === "ENOENT") return true;
    throw err;
  }
}

/**
 * Copies the template into `dir` and writes the files generated for this setup.
 * @param {{ dir: string, name: string, model: string, store: string, raglineSpec?: string }} options
 */
export async function createApp({ dir, name, model, store, raglineSpec }) {
  check(model, store);
  const problem = validateName(name);
  if (problem) throw new Error(problem);
  if (!(await isEmptyDir(dir))) {
    throw new Error(`The folder "${dir}" is not empty. Choose another name.`);
  }

  await mkdir(dir, { recursive: true });
  await cp(TEMPLATE_DIR, dir, { recursive: true });
  // npm drops .gitignore files from published packages, so the template ships "gitignore".
  await rename(join(dir, "gitignore"), join(dir, ".gitignore"));

  const env = envFiles(model, store);
  const steps = setupSteps(model, store);
  const readme = (await readFile(join(dir, "README.md"), "utf8"))
    .replaceAll("{{title}}", toTitle(name))
    .replaceAll("{{model}}", MODELS[model].display)
    .replaceAll("{{store}}", STORES[store].display)
    .replaceAll(
      "{{steps}}",
      [...steps, "Run `npm run dev` and open http://localhost:3000"]
        .map((s, i) => `${i + 1}. ${s}`)
        .join("\n"),
    );

  await Promise.all([
    writeFile(join(dir, "package.json"), packageJson(name, model, store, raglineSpec)),
    writeFile(join(dir, "lib", "rag.ts"), ragFile(model, store)),
    writeFile(join(dir, "lib", "brand.ts"), brandFile(name)),
    writeFile(join(dir, ".env.example"), env.example),
    writeFile(join(dir, ".env.local"), env.local),
    writeFile(join(dir, "README.md"), readme),
  ]);
}

/** lib/brand.ts: the app's name and welcome text. */
export function brandFile(name) {
  return [
    "/** Your app's name and texts. Change them freely. */",
    "export const brand = {",
    `  name: ${JSON.stringify(toTitle(name))},`,
    '  tagline: "Answers from your documents",',
    "};",
    "",
  ].join("\n");
}
