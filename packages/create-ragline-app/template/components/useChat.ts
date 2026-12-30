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

const STORAGE_KEY = "ragline-chat";
const newId = () => Math.random().toString(36).slice(2, 10);

/** The conversation, its streaming state, and the actions on it. */
export function useChat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const loaded = useRef(false);

  // Keep the conversation across reloads.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as Message[];
      if (Array.isArray(saved)) {
        setMessages(
          saved.map((m) =>
            m.status === "searching" || m.status === "streaming"
              ? { ...m, status: "stopped" }
              : m,
          ),
        );
      }
    } catch {
      // A broken entry: start fresh.
    }
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (!loaded.current || busy) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-50)));
  }, [messages, busy]);

  const update = (id: string, change: (m: Message) => Partial<Message>) =>
    setMessages((all) => all.map((m) => (m.id === id ? { ...m, ...change(m) } : m)));

  const ask = useCallback(async (question: string, before: Message[]) => {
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
    setMessages([...before, user, reply]);
    setBusy(true);
    const abort = new AbortController();
    controller.current = abort;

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
            update(reply.id, () => ({ sources: event.sources, status: "streaming" }));
          } else if (event.type === "token") {
            update(reply.id, (m) => ({ content: m.content + event.text }));
          } else if (event.type === "error") {
            update(reply.id, () => ({ status: "error", error: event.error }));
          } else {
            update(reply.id, (m) => ({
              status: m.status === "error" ? "error" : "done",
            }));
          }
        }
      }
    } catch (err) {
      if (abort.signal.aborted) {
        update(reply.id, () => ({ status: "stopped" }));
      } else {
        const message =
          err instanceof TypeError
            ? "Can't reach the server. Is it running?"
            : (err as Error).message;
        update(reply.id, () => ({ status: "error", error: message }));
      }
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }, []);

  const send = useCallback(
    (question: string) => {
      const text = question.trim();
      if (text && !busy) void ask(text, messages);
    },
    [ask, busy, messages],
  );

  /** Asks the last question again, replacing its answer. */
  const retry = useCallback(() => {
    if (busy) return;
    const lastUser = messages.map((m) => m.role).lastIndexOf("user");
    if (lastUser >= 0) void ask(messages[lastUser].content, messages.slice(0, lastUser));
  }, [ask, busy, messages]);

  const stop = useCallback(() => controller.current?.abort(), []);

  const reset = useCallback(() => {
    controller.current?.abort();
    setMessages([]);
    localStorage.removeItem(STORAGE_KEY);
  }, []);

  return { messages, busy, send, retry, stop, reset };
}
