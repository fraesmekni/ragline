import type { Source } from "@/lib/types";

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  /** searching: waiting for sources; streaming: writing the answer. */
  status?: "searching" | "streaming" | "done" | "stopped" | "error";
  error?: string;
}

export interface Conversation {
  id: string;
  /** The first question, shortened. */
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
}

/** Where chats are kept: in the browser, or on the server when the app has login. */
export interface ChatStore {
  /** The saved chats, and the chat that was open last on this device. */
  load(): Promise<{ chats: Conversation[]; activeId: string | null }>;
  /** Saves after a change: all chats, the ones that changed, and the ids deleted. */
  save(all: Conversation[], changed: Conversation[], deleted: string[]): Promise<void>;
  /** Remembers the open chat on this device. */
  setActive(id: string | null): void;
}

export const MAX_CHATS = 50;
export const MAX_MESSAGES = 100;
export const ACTIVE_KEY = "ragline-active-chat";

export const newId = () => Math.random().toString(36).slice(2, 10);

export function titleFor(question: string): string {
  const line = question.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line;
}

/** An answer cut off by a reload can't resume: show it as stopped. */
export const settle = (messages: Message[]) =>
  messages.map((m) =>
    m.status === "searching" || m.status === "streaming"
      ? { ...m, status: "stopped" as const }
      : m,
  );

/** A chat with only its most recent messages, as it is saved. */
export const trimmed = (c: Conversation): Conversation => ({
  ...c,
  messages: c.messages.slice(-MAX_MESSAGES),
});

/** The chat that was open last on this device, if it still exists. */
export function lastActive(chats: Conversation[]): string | null {
  const last = localStorage.getItem(ACTIVE_KEY);
  return last && chats.some((c) => c.id === last) ? last : null;
}

export function rememberActive(id: string | null): void {
  if (id) localStorage.setItem(ACTIVE_KEY, id);
  else localStorage.removeItem(ACTIVE_KEY);
}
