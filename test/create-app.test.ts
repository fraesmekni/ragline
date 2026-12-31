import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectPackageManager,
  parseArgs,
} from "../packages/create-ragline-app/src/cli.js";
import { MODELS, STORES, VERSIONS } from "../packages/create-ragline-app/src/choices.js";
import {
  afterStartSteps,
  createApp,
  envFiles,
  packageJson,
  ragFile,
  readmeFor,
  requiredEnv,
  setupSteps,
  toTitle,
  validateName,
} from "../packages/create-ragline-app/src/generate.js";

const models = Object.keys(MODELS);
const stores = Object.keys(STORES);

/** Syntax errors in generated TypeScript, if any. */
function syntaxErrors(code: string): string[] {
  const out = ts.transpileModule(code, { reportDiagnostics: true, fileName: "rag.ts" });
  return (out.diagnostics ?? []).map((d) =>
    ts.flattenDiagnosticMessageText(d.messageText, "\n"),
  );
}

describe("create-ragline-app generator", () => {
  it("validates project names like npm does", () => {
    expect(validateName("my-rag-app")).toBeUndefined();
    expect(validateName("app.v2_test")).toBeUndefined();
    expect(validateName("")).toMatch(/name/);
    expect(validateName("My App")).toMatch(/lowercase/);
    expect(validateName("../evil")).toMatch(/lowercase/);
    expect(validateName("_private")).toMatch(/starting/);
    expect(validateName("node_modules")).toMatch(/reserved/);
    expect(validateName("a".repeat(215))).toMatch(/too long/);
    expect(toTitle("my-rag_app.v2")).toBe("My Rag App V2");
  });

  it("generates valid TypeScript for every model and store", () => {
    for (const model of models) {
      for (const store of stores) {
        const code = ragFile(model, store);
        expect(syntaxErrors(code), `${model} + ${store}`).toEqual([]);
        expect(code).toContain(MODELS[model].embedder);
        expect(code).toContain(STORES[store].code);
        for (const line of [...MODELS[model].imports, ...STORES[store].imports]) {
          expect(code).toContain(line);
        }
        expect(code).toContain(
          `requiredEnv: string[] = ${JSON.stringify(requiredEnv(model, store))}`,
        );
        // One chat model, used to answer and, with RAGLINE_RERANK, to rerank.
        expect(code).toContain(`const llm = ${MODELS[model].llm};`);
        expect(code).toContain(
          'reranker: process.env.RAGLINE_RERANK === "true" ? reranker(llm) : undefined,',
        );
        expect(code).toContain(
          'import { cohereReranker, llmReranker } from "@faresmekni/ragline/rerank";',
        );
      }
    }
    // Thresholds only where they were tuned, batching only for local models.
    // One store per server, shared by every user's pipeline.
    expect(ragFile("openai", "postgres")).toContain(
      "export function buildRag(tenantId?: string)",
    );
    expect(ragFile("openai", "postgres")).toContain("store: (store ??= ");
    expect(ragFile("openai", "postgres")).toMatch(/^\s+tenantId,$/m);
    expect(ragFile("openai", "memory")).toContain("minScore: 0.72");
    expect(ragFile("google", "memory")).not.toContain("minScore");
    expect(ragFile("ollama", "memory")).toContain("embedBatchSize: 8");
    // A trace line per question, with a cost only where the prices are known.
    for (const model of models) {
      const code = ragFile(model, "memory");
      expect(code).toContain('import { logTrace } from "./trace";');
      expect(code).toContain("    onTrace: logTrace,");
    }
    expect(ragFile("openai", "memory")).toContain(
      "    prices: { embedding: 0.02, input: 0.15, output: 0.6 },",
    );
    expect(ragFile("ollama", "memory")).toContain("    prices: {},");
    expect(ragFile("anthropic", "memory")).toMatch(/^ {4}\/\/ prices: /m);
    expect(ragFile("google", "memory")).toMatch(/^ {4}\/\/ prices: /m);
    expect(() => ragFile("gpt", "memory")).toThrow(/Unknown model/);
    expect(() => ragFile("openai", "redis")).toThrow(/Unknown store/);
  });

  it("lists the keys each setup needs, without duplicates", () => {
    expect(requiredEnv("ollama", "memory")).toEqual([]);
    expect(requiredEnv("anthropic", "postgres")).toEqual([
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "DATABASE_URL",
    ]);
    expect(requiredEnv("openai", "mongodb")).toEqual(["OPENAI_API_KEY", "MONGODB_URI"]);
    expect(setupSteps("ollama", "memory")[0]).toMatch(/ollama pull/);
    expect(setupSteps("openai", "postgres")).toEqual([
      "Add OPENAI_API_KEY, DATABASE_URL to .env.local",
    ]);
    expect(requiredEnv("openai", "mongodb", true)).toEqual([
      "OPENAI_API_KEY",
      "MONGODB_URI",
      "BETTER_AUTH_SECRET",
    ]);
    // The secret is generated, so it isn't a step.
    expect(setupSteps("openai", "postgres", true)).toEqual([
      "Add OPENAI_API_KEY, DATABASE_URL to .env.local",
    ]);
    // Creating the first account needs the app running, so it comes after starting it.
    expect(afterStartSteps(true)).toEqual(["Open the app and create the first account"]);
    expect(afterStartSteps(false)).toEqual([]);
    expect(() => ragFile("openai", "memory", true)).toThrow(/needs a database/);
  });

  it("writes package.json with exact versions and only the drivers needed", () => {
    const pkg = JSON.parse(packageJson("shop", "anthropic", "postgres"));
    expect(pkg.dependencies).toMatchObject({
      "@faresmekni/ragline": "^0.6.0",
      next: VERSIONS.next,
      pg: VERSIONS.pg,
      ai: VERSIONS.ai,
      "@ai-sdk/anthropic": VERSIONS["@ai-sdk/anthropic"],
    });
    expect(pkg.dependencies.mongodb).toBeUndefined();
    expect(pkg.private).toBe(true);
    const plain = JSON.parse(
      packageJson("shop", "ollama", "memory", "file:../ragline.tgz"),
    );
    expect(Object.keys(plain.dependencies).sort()).toEqual([
      "@faresmekni/ragline",
      "next",
      "react",
      "react-dom",
      "unpdf",
    ]);
    expect(plain.dependencies["@faresmekni/ragline"]).toBe("file:../ragline.tgz");
    expect(JSON.parse(packageJson("shop", "google", "memory")).engines.node).toBe(">=22");
    for (const v of Object.values(VERSIONS)) expect(v).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.dependencies["better-auth"]).toBeUndefined();
    const withLogin = JSON.parse(
      packageJson("shop", "openai", "mongodb", undefined, true),
    );
    expect(withLogin.dependencies["better-auth"]).toBe(VERSIONS["better-auth"]);
    expect(withLogin.dependencies.mongodb).toBe(VERSIONS.mongodb);
  });

  it("documents every key in the env files, with empty values", () => {
    const { example, local } = envFiles("anthropic", "mongodb");
    expect(local).toBe(example);
    for (const key of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "MONGODB_URI"]) {
      expect(example).toMatch(new RegExp(`^${key}=$`, "m"));
    }
    expect(envFiles("ollama", "memory").example).toContain("OLLAMA_HOST");
    expect(envFiles("openai", "memory").example).toContain("# RAGLINE_RERANK=true");
    expect(envFiles("openai", "memory").example).toContain("# RAGLINE_TRACE=false");
    expect(example).not.toContain("BETTER_AUTH");
  });

  it("fills the session secret in .env.local only", () => {
    const { example, local } = envFiles("openai", "postgres", true, "c2VjcmV0");
    expect(example).toMatch(/^BETTER_AUTH_SECRET=$/m);
    expect(local).toMatch(/^BETTER_AUTH_SECRET=c2VjcmV0$/m);
    expect(example).toContain("# GOOGLE_CLIENT_ID=");
    expect(example).toContain("# GITHUB_CLIENT_SECRET=");
    expect(example).toContain("# ALLOWED_EMAILS=");
    expect(example).toContain("# RESEND_API_KEY=");
    expect(example).not.toContain("RAGLINE_ADMIN_PASSWORD");
    expect(envFiles("openai", "postgres").example).toContain("# RAGLINE_ADMIN_PASSWORD=");
  });

  it("keeps the README blocks for the setup", () => {
    const text =
      "a\n<!-- auth -->\nlogin\n<!-- /auth -->\n<!-- no-auth -->\nopen\n<!-- /no-auth -->\nb\n";
    expect(readmeFor(text, true)).toBe("a\nlogin\nb\n");
    expect(readmeFor(text, false)).toBe("a\nopen\nb\n");
  });
});

describe("createApp", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "create-ragline-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("copies the template and writes the files for the chosen setup", async () => {
    const app = join(dir, "help-center");
    await createApp({
      dir: app,
      name: "help-center",
      model: "openai",
      store: "postgres",
    });
    for (const file of [
      ".gitignore",
      ".env.local",
      ".env.example",
      "package.json",
      "lib/rag.ts",
      "lib/brand.ts",
      "lib/server.ts",
      "lib/trace.ts",
      "app/page.tsx",
      "app/api/chat/route.ts",
      "components/ChatApp.tsx",
      "docs/warranty.pdf",
    ]) {
      expect(existsSync(join(app, file)), file).toBe(true);
    }
    expect(existsSync(join(app, "gitignore"))).toBe(false);
    expect(await readFile(join(app, ".gitignore"), "utf8")).toContain(".env.local");
    const readme = await readFile(join(app, "README.md"), "utf8");
    expect(readme).toContain("# Help Center");
    expect(readme).toContain("OpenAI · gpt-4o-mini · PostgreSQL");
    expect(readme).toContain("1. Add OPENAI_API_KEY, DATABASE_URL to .env.local");
    expect(readme).not.toMatch(/\{\{\w+\}\}/);
    expect(await readFile(join(app, "lib/brand.ts"), "utf8")).toContain('"Help Center"');
    expect(readme).not.toContain("<!--");
    expect(readme).toContain("sample documents");
    expect(readme).not.toContain("BETTER_AUTH_URL");
    expect(await readFile(join(app, "lib/user.ts"), "utf8")).toContain(
      "authEnabled = false",
    );
    expect(existsSync(join(app, "app/login"))).toBe(false);
  });

  for (const store of ["postgres", "mongodb"]) {
    it(`adds login with ${store}`, async () => {
      const app = join(dir, `with-login-${store}`);
      await createApp({
        dir: app,
        name: "with-login",
        model: "openai",
        store,
        auth: true,
      });
      for (const file of [
        "lib/auth.ts",
        "lib/auth-options.ts",
        "lib/auth-client.ts",
        "lib/chats.ts",
        "lib/db.ts",
        "app/login/page.tsx",
        "app/api/auth/[...all]/route.ts",
        "app/api/chats/route.ts",
        "app/api/chats/[id]/route.ts",
        "components/LoginForm.tsx",
      ]) {
        expect(existsSync(join(app, file)), file).toBe(true);
      }
      expect(existsSync(join(app, "docs"))).toBe(false);
      expect(await readFile(join(app, "lib/user.ts"), "utf8")).toContain(
        "authEnabled = true",
      );
      const auth = await readFile(join(app, "lib/auth.ts"), "utf8");
      expect(auth).toContain(store === "mongodb" ? "mongodbAdapter" : "getPool()");
      const local = await readFile(join(app, ".env.local"), "utf8");
      expect(local).toMatch(/^BETTER_AUTH_SECRET=[A-Za-z0-9+/]{43}=$/m);
      const readme = await readFile(join(app, "README.md"), "utf8");
      expect(readme).not.toContain("<!--");
      expect(readme).not.toContain("sample documents");
      expect(readme).toContain("BETTER_AUTH_URL");
      expect(readme.indexOf("npm run dev")).toBeLessThan(
        readme.indexOf("create the first account"),
      );
      const pkg = JSON.parse(await readFile(join(app, "package.json"), "utf8"));
      expect(pkg.dependencies["better-auth"]).toBe(VERSIONS["better-auth"]);
    });
  }

  it("refuses login without a database", async () => {
    await expect(
      createApp({
        dir: join(dir, "nope"),
        name: "nope",
        model: "openai",
        store: "memory",
        auth: true,
      }),
    ).rejects.toThrow(/needs a database/);
  });

  it("refuses a folder that already has files, and bad names", async () => {
    const app = join(dir, "taken");
    await mkdir(app);
    await writeFile(join(app, "notes.txt"), "mine");
    await expect(
      createApp({ dir: app, name: "taken", model: "openai", store: "memory" }),
    ).rejects.toThrow(/not empty/);
    await expect(
      createApp({
        dir: join(dir, "x"),
        name: "Bad Name",
        model: "openai",
        store: "memory",
      }),
    ).rejects.toThrow(/lowercase/);
  });
});

describe("create-ragline-app arguments", () => {
  it("parses a name and options", () => {
    expect(
      parseArgs(["shop", "--model", "ollama", "--store=postgres", "--no-install", "-y"]),
    ).toEqual({
      name: "shop",
      model: "ollama",
      store: "postgres",
      install: false,
      yes: true,
      help: false,
    });
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(() => parseArgs(["--model"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--model", "gpt"])).toThrow(/Unknown model/);
    expect(() => parseArgs(["--store", "redis"])).toThrow(/Unknown store/);
    expect(() => parseArgs(["--force"])).toThrow(/Unknown option/);
    expect(parseArgs(["--store", "mongodb", "--auth"]).auth).toBe(true);
    expect(parseArgs(["--no-auth"]).auth).toBe(false);
    expect(parseArgs([]).auth).toBeUndefined();
    expect(() => parseArgs(["--store", "memory", "--auth"])).toThrow(/needs a database/);
    expect(() => parseArgs(["a", "b"])).toThrow(/Unexpected argument/);
  });

  it("detects the package manager that ran it", () => {
    expect(detectPackageManager("pnpm/9.0.0 npm/? node/v22")).toBe("pnpm");
    expect(detectPackageManager("yarn/4.1.0 npm/? node/v22")).toBe("yarn");
    expect(detectPackageManager("bun/1.1.0")).toBe("bun");
    expect(detectPackageManager("npm/10.0.0 node/v22")).toBe("npm");
    expect(detectPackageManager("")).toBe("npm");
  });
});
