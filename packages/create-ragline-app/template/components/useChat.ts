"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatEvent } from "@/lib/types";
import { type Conversation, type Message, newId, titleFor } from "./chatData";
import { chatStore } from "./chatStore";

export type { Conversation, Message } from "./chatData";

/** The saved chats, the open one, its streaming state, and the actions on them. */
export function useChat() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  /** null: a new chat, created when its first question is sent. */
  const [activeId, setActiveId] = useState<string | null>(null);
  /** The chats writing an answer right now. */
  const [streaming, setStreaming] = useState<string[]>([]);
  const controllers = useRef(new Map<string, AbortController>());
  const [loaded, setLoaded] = useState(false);
  /** The chats as last saved, to send only what changed. */
  const saved = useRef(new Map<string, Conversation>());
  const saving = useRef(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    chatStore
      .load()
      .then(({ chats, activeId: last }) => {
        if (cancelled) return;
        saved.current = new Map(chats.map((c) => [c.id, c]));
        setConversations(chats);
        setActiveId(last);
      })
      .catch((err: unknown) => console.error("Could not load the chats:", err))
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, []);

  // Save once answers are complete, not on every streamed word.
  useEffect(() => {
    if (!loaded || streaming.length > 0) return;
    const changed = conversations.filter((c) => saved.current.get(c.id) !== c);
    const ids = new Set(conversations.map((c) => c.id));
    const deleted = [...saved.current.keys()].filter((id) => !ids.has(id));
    if (changed.length === 0 && deleted.length === 0) return;
    const snapshot = new Map(conversations.map((c) => [c.id, c]));
    // One save at a time, in order. A failed save is tried again with the next change.
    saving.current = saving.current
      .then(() => chatStore.save(conversations, changed, deleted))
      .then(() => {
        saved.current = snapshot;
      })
      .catch((err: unknown) => console.error("Could not save the chats:", err));
  }, [conversations, streaming, loaded]);
  useEffect(() => {
    if (loaded) chatStore.setActive(activeId);
  }, [activeId, loaded]);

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
