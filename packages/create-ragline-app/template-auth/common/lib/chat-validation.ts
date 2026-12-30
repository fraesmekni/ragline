import type { Conversation, Message } from "@/components/chatData";
import { UserError } from "./errors";
import type { Source } from "./types";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const STATUSES = new Set(["searching", "streaming", "done", "stopped", "error"]);

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? value.slice(0, max) : "";
const time = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : Date.now();

export function isChatId(id: string): boolean {
  return ID.test(id);
}

function toSource(value: unknown): Source | undefined {
  const s = value as Partial<Source> | null;
  if (!s || typeof s.docId !== "string" || typeof s.n !== "number") return undefined;
  return {
    n: s.n,
    docId: text(s.docId, 300),
    title: text(s.title, 300),
    ...(typeof s.page === "number" ? { page: s.page } : {}),
    ...(typeof s.row === "number" ? { row: s.row } : {}),
    text: text(s.text, 1500),
    ...(s.keywordMatch === true ? { keywordMatch: true } : {}),
  };
}

function toMessage(value: unknown): Message | undefined {
  const m = value as Partial<Message> | null;
  if (!m || typeof m.id !== "string" || (m.role !== "user" && m.role !== "assistant")) {
    return undefined;
  }
  const sources = Array.isArray(m.sources)
    ? m.sources
        .slice(0, 20)
        .map(toSource)
        .filter((s): s is Source => s !== undefined)
    : undefined;
  return {
    id: text(m.id, 64),
    role: m.role,
    content: text(m.content, 20_000),
    ...(sources ? { sources } : {}),
    ...(m.status && STATUSES.has(m.status) ? { status: m.status } : {}),
    ...(m.error ? { error: text(m.error, 500) } : {}),
  };
}

/**
 * A chat sent by the browser, checked and cut to size, so one user can't store
 * anything else or fill the database. Fields that don't belong are dropped.
 */
export function toConversation(id: string, value: unknown): Conversation {
  const c = value as Partial<Conversation> | null;
  if (!c || !Array.isArray(c.messages))
    throw new UserError("Send a chat with its messages.");
  return {
    id,
    title: text(c.title, 200) || "New chat",
    createdAt: time(c.createdAt),
    updatedAt: time(c.updatedAt),
    messages: c.messages
      .slice(-100)
      .map(toMessage)
      .filter((m): m is Message => m !== undefined),
  };
}
