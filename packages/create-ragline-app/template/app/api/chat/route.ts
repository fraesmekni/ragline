import type { SearchResult } from "@faresmekni/ragline";
import { checkSize, describeError, errorResponse, ragFor, UserError } from "@/lib/server";
import type { ChatEvent, Source } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function title(s: SearchResult): string {
  const fromMeta = s.metadata?.title;
  if (typeof fromMeta === "string" && fromMeta.trim()) return fromMeta.trim();
  return s.docId.split("/").pop() ?? s.docId;
}

function toSource(s: SearchResult, i: number): Source {
  const page = s.metadata?.page;
  const row = s.metadata?.row;
  return {
    n: i + 1,
    docId: s.docId,
    title: title(s),
    ...(typeof page === "number" ? { page } : {}),
    ...(typeof row === "number" ? { row } : {}),
    text: s.text.length > 1200 ? `${s.text.slice(0, 1200)}…` : s.text,
    ...(s.keywordMatch ? { keywordMatch: true } : {}),
  };
}

/** Keeps only well-formed messages: Ragline validates and trims the rest. */
function readHistory(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (m): m is { role: "user" | "assistant"; content: string } =>
        (m?.role === "user" || m?.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim() !== "",
    )
    .map(({ role, content }) => ({ role, content }));
}

/**
 * Answers a question as a stream of JSON lines: the sources first, so the
 * page can show them at once, then the answer token by token.
 */
export async function POST(request: Request): Promise<Response> {
  let answer;
  try {
    const rag = await ragFor(); // with login: signed in before anything is read
    checkSize(request, 1024 * 1024);
    const body = (await request.json().catch(() => null)) as {
      question?: unknown;
      history?: unknown;
    } | null;
    const question = typeof body?.question === "string" ? body.question.trim() : "";
    if (!question) throw new UserError("Ask a question.");
    answer = await rag.query(question, {
      stream: true,
      history: readHistory(body?.history),
    });
  } catch (err) {
    return errorResponse(err);
  }

  const encoder = new TextEncoder();
  const line = (event: ChatEvent) => encoder.encode(`${JSON.stringify(event)}\n`);
  const tokens = answer.textStream[Symbol.asyncIterator]();
  const { sources } = answer;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(line({ type: "sources", sources: sources.map(toSource) }));
    },
    async pull(controller) {
      try {
        const next = await tokens.next();
        if (next.done) {
          controller.enqueue(line({ type: "done" }));
          controller.close();
        } else {
          controller.enqueue(line({ type: "token", text: next.value }));
        }
      } catch (err) {
        controller.enqueue(line({ type: "error", error: describeError(err).message }));
        controller.close();
      }
    },
    // The user pressed stop or left: stop generating (and paying for) tokens.
    async cancel() {
      await tokens.return?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
