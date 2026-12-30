import { existsSync } from "node:fs";
import { RaglineError } from "@faresmekni/ragline";
import type { RAG } from "@faresmekni/ragline";
import { UserError } from "./errors";
import { buildRag, requiredEnv, setup } from "./rag";
import { currentUser } from "./user";

export { UserError };

/** Upload and delete are hidden when true, e.g. for a public demo. */
export const readOnly = process.env.RAGLINE_READ_ONLY === "true";
export const hybrid = process.env.RAGLINE_HYBRID !== "false";
export const rerank = process.env.RAGLINE_RERANK === "true";
export { setup };

/** Environment variables still missing from .env.local. */
export function missingEnv(): string[] {
  return requiredEnv.filter((key) => !process.env[key]?.trim());
}

// One pipeline per knowledge base, kept across hot reloads in development.
const cache = globalThis as typeof globalThis & {
  __ragline?: Map<string, Promise<RAG>>;
};

/** The most pipelines kept at once: the least recently used are dropped. */
const MAX_PIPELINES = 500;

/** Refuses a request body larger than `max` bytes before reading it. */
export function checkSize(request: Request, max: number): void {
  if (Number(request.headers.get("content-length") ?? 0) > max) {
    throw new UserError("This request is too large.", 413);
  }
}

/**
 * The pipeline for whoever sent the request: with login, the signed-in user's
 * own knowledge base, which no one else can see; without, the shared one.
 */
export async function ragFor(): Promise<RAG> {
  const user = await currentUser();
  return getRag(user?.id);
}

/**
 * A RAG pipeline, created on first use. `tenantId` keeps each user's documents
 * apart. When the shared knowledge base is empty, the sample documents in
 * ./docs are added, so the app works at once.
 */
export function getRag(tenantId?: string): Promise<RAG> {
  const pipelines = (cache.__ragline ??= new Map());
  const key = tenantId ?? "";
  let rag = pipelines.get(key);
  if (rag) {
    pipelines.delete(key); // most recently used last
    pipelines.set(key, rag);
  } else {
    rag = start(tenantId).catch((err: unknown) => {
      pipelines.delete(key); // try again on the next request
      throw err;
    });
    pipelines.set(key, rag);
    if (pipelines.size > MAX_PIPELINES) {
      const oldest = pipelines.keys().next().value;
      if (oldest !== undefined) pipelines.delete(oldest);
    }
  }
  return rag;
}

async function start(tenantId?: string): Promise<RAG> {
  const missing = missingEnv();
  if (missing.length > 0) {
    throw new UserError(`Add ${missing.join(", ")} to .env.local, then restart.`, 503);
  }
  const rag = buildRag(tenantId);
  if (!tenantId && existsSync("docs") && (await rag.listDocuments()).length === 0) {
    await rag.ingest("docs");
  }
  return rag;
}

/** Turns any error into a message for the page. Details stay in the server log. */
export function describeError(err: unknown): { message: string; status: number } {
  if (err instanceof UserError) return { message: err.message, status: err.status };
  if (err instanceof RaglineError) {
    if (err.code === "RATE_LIMITED") {
      return { message: "Too many questions. Wait a minute and try again.", status: 429 };
    }
    if (err.code === "LIMIT_EXCEEDED") return { message: err.message, status: 400 };
    if (err.status === 401 || err.status === 403) {
      return {
        message: "The AI provider rejected the API key. Check .env.local.",
        status: 502,
      };
    }
    if (err.status === 429) {
      return {
        message: "The AI provider is rate limiting or out of credit.",
        status: 502,
      };
    }
  }
  const text = err instanceof Error ? err.message : String(err);
  if (/ECONNREFUSED.*11434|fetch failed/i.test(text) && setup.model.includes("Ollama")) {
    return { message: "Ollama is not running. Start it, then try again.", status: 502 };
  }
  // Ragline's own setup errors (wrong database URL, missing index...) explain what to do.
  if (/connect|database|index|password|ENOTFOUND|extension|pooler/i.test(text)) {
    return { message: text, status: 502 };
  }
  console.error(err);
  return {
    message: "Something went wrong. See the server log for details.",
    status: 500,
  };
}

export function errorResponse(err: unknown): Response {
  const { message, status } = describeError(err);
  return Response.json({ error: message }, { status });
}
