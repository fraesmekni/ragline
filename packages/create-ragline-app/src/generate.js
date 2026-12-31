import { randomBytes } from "node:crypto";
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENV_HELP, MODELS, RAGLINE_VERSION, STORES, VERSIONS } from "./choices.js";

export const TEMPLATE_DIR = fileURLToPath(new URL("../template", import.meta.url));
/** Files added or replaced for an app with login: common ones, then per database. */
export const AUTH_TEMPLATE_DIR = fileURLToPath(
  new URL("../template-auth", import.meta.url),
);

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
export function requiredEnv(model, store, auth = false) {
  return [
    ...new Set([
      ...MODELS[model].env,
      ...STORES[store].env,
      ...(auth ? ["BETTER_AUTH_SECRET"] : []),
    ]),
  ];
}

/** Login needs a database for users, sessions and chats. */
function checkAuth(store, auth) {
  if (auth && store === "memory") {
    throw new Error("Login needs a database: choose PostgreSQL or MongoDB.");
  }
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
export function ragFile(model, store, auth = false) {
  check(model, store);
  checkAuth(store, auth);
  const m = MODELS[model];
  const s = STORES[store];
  const options = [
    `    embedder: ${m.embedder},`,
    "    llm,",
    "    store: (store ??= " + s.code + "),",
    "    // Keeps each user's documents apart. Without login, everyone shares one knowledge base.",
    "    tenantId,",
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
  options.push(
    "    limits: { maxQueriesPerMinute: 60, maxQuestionLength: 2000 },",
    "    // One line per question in the terminal: time, sources, tokens and cost. See lib/trace.ts.",
    "    onTrace: logTrace,",
    m.prices === "prices: {},"
      ? "    // Local models are free: each line shows a cost of $0."
      : m.prices.startsWith("//")
        ? "    // For a cost in each line, copy your provider's prices (US dollars per million tokens):"
        : "    // US dollars per million tokens, for the cost in each line. Check your provider's prices.",
    `    ${m.prices}`,
  );

  return [
    "// Your AI model and your database. This is the only file that knows about them:",
    "// change them here, and the rest of the app keeps working.",
    "// Docs: https://fraesmekni.github.io/ragline/",
    'import { createRAG, type LLM, type VectorStore } from "@faresmekni/ragline";',
    ...[
      ...m.imports,
      ...s.imports,
      'import { cohereReranker, llmReranker } from "@faresmekni/ragline/rerank";',
    ].sort(),
    'import { logTrace } from "./trace";',
    "",
    "/** Environment variables this setup needs. The app shows a setup screen until they are set. */",
    `export const requiredEnv: string[] = ${JSON.stringify(requiredEnv(model, store, auth))};`,
    "",
    "/** Shown in the sidebar. */",
    `export const setup = { model: ${JSON.stringify(m.display)}, store: ${JSON.stringify(s.display)} };`,
    "",
    "function reranker(llm: LLM) {",
    "  return process.env.COHERE_API_KEY ? cohereReranker() : llmReranker(llm);",
    "}",
    "",
    "// One store for every pipeline, so they share the database connection.",
    "let store: VectorStore | undefined;",
    "",
    "export function buildRag(tenantId?: string) {",
    `  const llm = ${m.llm};`,
    "  return createRAG({",
    ...options,
    "  });",
    "}",
    "",
  ].join("\n");
}

/** package.json, with only the drivers this setup needs. */
export function packageJson(
  name,
  model,
  store,
  raglineSpec = RAGLINE_VERSION,
  auth = false,
) {
  check(model, store);
  checkAuth(store, auth);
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
      ...(auth ? ["better-auth"] : []),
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
      // lib/db.ts uses pg directly in an app with login.
      ...(auth && store === "postgres" ? ["@types/pg"] : []),
      "typescript",
    ]),
    engines: { node: model === "google" ? ">=22" : ">=20" },
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/**
 * .env.example documents every variable, with empty values. .env.local is the same,
 * plus the generated session secret when the app has login.
 * @param {string} model
 * @param {string} store
 * @param {boolean} [auth]
 * @param {string} [secret]
 */
export function envFiles(model, store, auth = false, secret) {
  const lines = [
    "# Secrets for this app. .env.local is gitignored: never commit it.",
    "",
  ];
  for (const key of requiredEnv(model, store, auth)) {
    lines.push(`# ${ENV_HELP[key]}`, `${key}=`, "");
  }
  if (auth) {
    lines.push(
      "# Your site's address, once deployed (optional on localhost).",
      "# BETTER_AUTH_URL=https://your-app.example.com",
      "",
      "# Optional: sign-in with Google and GitHub. The buttons appear once both keys are set.",
      "# Callback URLs: <your site>/api/auth/callback/google and .../github",
      "# GOOGLE_CLIENT_ID=",
      "# GOOGLE_CLIENT_SECRET=",
      "# GITHUB_CLIENT_ID=",
      "# GITHUB_CLIENT_SECRET=",
      "",
      "# Optional: send emails with Resend (https://resend.com), to confirm new accounts and reset",
      "# passwords. Needs all three, and BETTER_AUTH_URL above (http://localhost:3000 locally).",
      "# RESEND_API_KEY=",
      "# EMAIL_FROM=Your App <hello@your-domain.com>",
      "",
      "# Optional: who may create an account. Exact addresses, or a domain (@example.com).",
      "# ALLOWED_EMAILS=ada@example.com, @example.com",
      "",
    );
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
    "# RAGLINE_TRACE=false       # no trace line per question (on in development, off in production)",
    ...(auth
      ? []
      : [
          "# RAGLINE_ADMIN_PASSWORD=   # visitors can ask; only you add and delete documents",
        ]),
    "",
  );
  const example = lines.join("\n");
  // The session secret is filled in .env.local only, never in the example file.
  const local =
    auth && secret
      ? example.replace("BETTER_AUTH_SECRET=\n", `BETTER_AUTH_SECRET=${secret}\n`)
      : example;
  return { example, local };
}

/** Steps before starting the app, as shown at the end of the CLI and in the README. */
export function setupSteps(model, store, auth = false) {
  const steps = [];
  // The session secret is already filled in.
  const env = requiredEnv(model, store, auth).filter((k) => k !== "BETTER_AUTH_SECRET");
  if (env.length > 0) steps.push(`Add ${env.join(", ")} to .env.local`);
  if (model === "ollama")
    steps.push("Pull the models: ollama pull llama3.2 && ollama pull nomic-embed-text");
  return steps;
}

/** Steps once the app is running. */
export function afterStartSteps(auth = false) {
  return auth ? ["Open the app and create the first account"] : [];
}

/** Keeps the README blocks for this setup: <!-- auth --> or <!-- no-auth -->. */
export function readmeFor(text, auth) {
  const drop = auth ? "no-auth" : "auth";
  const keep = auth ? "auth" : "no-auth";
  return text
    .replace(new RegExp(`<!-- ${drop} -->[\\s\\S]*?<!-- /${drop} -->\\n?`, "g"), "")
    .replace(new RegExp(`<!-- /?${keep} -->\\n?`, "g"), "")
    .replace(/\n{3,}/g, "\n\n");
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
 * @param {{ dir: string, name: string, model: string, store: string, auth?: boolean, raglineSpec?: string }} options
 */
export async function createApp({ dir, name, model, store, auth = false, raglineSpec }) {
  check(model, store);
  checkAuth(store, auth);
  const problem = validateName(name);
  if (problem) throw new Error(problem);
  if (!(await isEmptyDir(dir))) {
    throw new Error(`The folder "${dir}" is not empty. Choose another name.`);
  }

  await mkdir(dir, { recursive: true });
  await cp(TEMPLATE_DIR, dir, { recursive: true });
  // npm drops .gitignore files from published packages, so the template ships "gitignore".
  await rename(join(dir, "gitignore"), join(dir, ".gitignore"));
  if (auth) {
    await cp(join(AUTH_TEMPLATE_DIR, "common"), dir, { recursive: true });
    await cp(join(AUTH_TEMPLATE_DIR, store), dir, { recursive: true });
    // Each user starts with an empty knowledge base: no shared samples.
    await rm(join(dir, "docs"), { recursive: true, force: true });
  }

  const env = envFiles(model, store, auth, randomBytes(32).toString("base64"));
  const steps = setupSteps(model, store, auth);
  const readme = readmeFor(await readFile(join(dir, "README.md"), "utf8"), auth)
    .replaceAll("{{title}}", toTitle(name))
    .replaceAll("{{model}}", MODELS[model].display)
    .replaceAll("{{store}}", STORES[store].display)
    .replaceAll(
      "{{steps}}",
      [
        ...steps,
        "Run `npm run dev` and open http://localhost:3000",
        ...afterStartSteps(auth),
      ]
        .map((s, i) => `${i + 1}. ${s}`)
        .join("\n"),
    );

  await Promise.all([
    writeFile(
      join(dir, "package.json"),
      packageJson(name, model, store, raglineSpec, auth),
    ),
    writeFile(join(dir, "lib", "rag.ts"), ragFile(model, store, auth)),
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
