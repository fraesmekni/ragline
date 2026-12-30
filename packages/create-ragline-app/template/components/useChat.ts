"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatEvent, Source } from "@/lib/types";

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

/** Chats are saved in this browser only: nothing is stored on the server. */
const STORAGE_KEY = "ragline-chats";
const ACTIVE_KEY = "ragline-active-chat";
/** The single conversation saved by earlier versions of the app. */
const OLD_KEY = "ragline-chat";
const MAX_CHATS = 50;
const MAX_MESSAGES = 100;

const newId = () => Math.random().toString(36).slice(2, 10);

function titleFor(question: string): string {
  const line = question.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line;
}

/** An answer cut off by a reload can't resume: show it as stopped. */
const settle = (messages: Message[]) =>
  messages.map((m) =>
    m.status === "searching" || m.status === "streaming"
      ? { ...m, status: "stopped" as const }
      : m,
  );

function loadConversations(): Conversation[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as Conversation[];
    const chats = Array.isArray(saved)
      ? saved
          .filter((c) => c && typeof c.id === "string" && Array.isArray(c.messages))
          .map((c) => ({ ...c, messages: settle(c.messages) }))
      : [];

    // Bring over the conversation saved by earlier versions.
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? "[]") as Message[];
    localStorage.removeItem(OLD_KEY);
    const first = Array.isArray(old) ? old.find((m) => m.role === "user") : undefined;
    if (first) {
      const now = Date.now();
      chats.unshift({
        id: newId(),
        title: titleFor(first.content),
        createdAt: now,
        updatedAt: now,
        messages: settle(old),
      });
    }
    return chats;
  } catch {
    // A broken entry: start fresh.
    return [];
  }
}

function saveConversations(chats: Conversation[]) {
  const trimmed = [...chats]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_CHATS)
    .map((c) => ({ ...c, messages: c.messages.slice(-MAX_MESSAGES) }));
  // When the browser's storage is full, keep the most recent chats.
  for (
    let keep = trimmed.length;
    keep >= 0;
    keep = keep === 0 ? -1 : Math.floor(keep / 2)
  ) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed.slice(0, keep)));
      return;
    } catch {
      // Full: try again with fewer chats.
    }
  }
}

/** The saved chats, the open one, its streaming state, and the actions on them. */
export function useChat() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  /** null: a new chat, created when its first question is sent. */
  const [activeId, setActiveId] = useState<string | null>(null);
  /** The chats writing an answer right now. */
  const [streaming, setStreaming] = useState<string[]>([]);
  const controllers = useRef(new Map<string, AbortController>());
  const loaded = useRef(false);

  useEffect(() => {
    const chats = loadConversations();
    setConversations(chats);
    const last = localStorage.getItem(ACTIVE_KEY);
    if (last && chats.some((c) => c.id === last)) setActiveId(last);
    loaded.current = true;
  }, []);

  // Save once answers are complete, not on every streamed word.
  useEffect(() => {
    if (loaded.current && streaming.length === 0) saveConversations(conversations);
  }, [conversations, streaming]);
  useEffect(() => {
    if (!loaded.current) return;
    if (activeId) localStorage.setItem(ACTIVE_KEY, activeId);
    else localStorage.removeItem(ACTIVE_KEY);
  }, [activeId]);

  const active = conversations.find((c) => c.id === activeId);
  const messages = active?.messages ?? [];
  const busy = activeId !== null && streaming.includes(activeId);

  const setMessages = (chatId: string, change: (messages: Message[]) => Message[]) =>
    setConversations((all) =>
      all.map((c) => (c.id === chatId ? { ...c, messages: change(c.messages) } : c)),
    );
  const update = (chatId: string, id: string, change: (m: Message) => Partial<Message>) =>
    setMessages(chatId, (all) =>
      all.map((m) => (m.id === id ? { ...m, ...change(m) } : m)),
    );

  const ask = useCallback(async (chatId: string, question: string, before: Message[]) => {
    const history = before
      .filter((m) => m.content && m.status !== "error")
      .map(({ role, content }) => ({ role, content }));
    const user: Message = { id: newId(), role: "user", content: question };
    const reply: Message = {
      id: newId(),
      role: "assistant",
      content: "",
      status: "searching",
    };
    setConversations((all) =>
      all.map((c) =>
        c.id === chatId
          ? { ...c, updatedAt: Date.now(), messages: [...before, user, reply] }
          : c,
      ),
    );
    setStreaming((s) => [...s, chatId]);
    const abort = new AbortController();
    controllers.current.set(chatId, abort);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history }),
        signal: abort.signal,
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `The server answered ${res.status}.`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffered = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffered += decoder.decode(value, { stream: true });
        const lines = buffered.split("\n");
        buffered = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as ChatEvent;
          if (event.type === "sources") {
            update(chatId, reply.id, () => ({
              sources: event.sources,
              status: "streaming",
            }));
          } else if (event.type === "token") {
            update(chatId, reply.id, (m) => ({ content: m.content + event.text }));
          } else if (event.type === "error") {
            update(chatId, reply.id, () => ({ status: "error", error: event.error }));
          } else {
            update(chatId, reply.id, (m) => ({
              status: m.status === "error" ? "error" : "done",
            }));
          }
        }
      }
    } catch (err) {
      if (abort.signal.aborted) {
        update(chatId, reply.id, () => ({ status: "stopped" }));
      } else {
        const message =
          err instanceof TypeError
            ? "Can't reach the server. Is it running?"
            : (err as Error).message;
        update(chatId, reply.id, () => ({ status: "error", error: message }));
      }
    } finally {
      controllers.current.delete(chatId);
      setStreaming((s) => s.filter((id) => id !== chatId));
    }
  }, []);

  const send = useCallback(
    (question: string) => {
      const text = question.trim();
      if (!text || busy) return;
      if (active) return void ask(active.id, text, active.messages);
      // The first question starts a new chat, named after it.
      const now = Date.now();
      const chat: Conversation = {
        id: newId(),
        title: titleFor(text),
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      setConversations((all) => [chat, ...all]);
      setActiveId(chat.id);
      void ask(chat.id, text, []);
    },
    [active, ask, busy],
  );

  /** Asks the last question again, replacing its answer. */
  const retry = useCallback(() => {
    if (!active || busy) return;
    const lastUser = active.messages.map((m) => m.role).lastIndexOf("user");
    if (lastUser >= 0) {
      void ask(
        active.id,
        active.messages[lastUser].content,
        active.messages.slice(0, lastUser),
      );
    }
  }, [active, ask, busy]);

  const stop = useCallback(() => {
    if (activeId) controllers.current.get(activeId)?.abort();
  }, [activeId]);

  const newChat = useCallback(() => setActiveId(null), []);
  const select = useCallback((id: string) => setActiveId(id), []);
  const remove = useCallback((id: string) => {
    controllers.current.get(id)?.abort();
    setConversations((all) => all.filter((c) => c.id !== id));
    setActiveId((current) => (current === id ? null : current));
  }, []);

  return {
    conversations,
    activeId,
    streaming,
    messages,
    busy,
    send,
    retry,
    stop,
    newChat,
    select,
    remove,
  };
}
