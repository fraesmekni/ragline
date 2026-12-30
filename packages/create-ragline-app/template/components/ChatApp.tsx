"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { brand } from "@/lib/brand";
import type { DocumentInfo, Status, UploadResult } from "@/lib/types";
import { Composer } from "./Composer";
import { Icon } from "./icons";
import { AssistantMessage, UserMessage } from "./Message";
import { fileName, Sidebar, type Theme } from "./Sidebar";
import { useChat } from "./useChat";

interface Toast {
  id: number;
  ok: boolean;
  title: string;
  detail?: string;
}

/** Questions for the sample documents; other documents get questions from their names. */
const SAMPLE_QUESTIONS = [
  "What's your return policy?",
  "How long does delivery take?",
  "What does the warranty cover?",
  "Can I change my order after placing it?",
];

function suggestionsFor(documents: DocumentInfo[]): string[] {
  if (documents.some((d) => d.docId === "docs/returns-and-refunds.md"))
    return SAMPLE_QUESTIONS;
  const names = documents.slice(0, 4).map((d) =>
    fileName(d.docId)
      .replace(/\.[^.]+$/, "")
      .replace(/[-_]+/g, " "),
  );
  return names.map((n, i) =>
    i % 2 === 0 ? `Summarize "${n}"` : `What are the key points of "${n}"?`,
  );
}

function applyTheme(theme: Theme) {
  const dark =
    theme === "dark" ||
    (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function ChatApp() {
  const chat = useChat();
  const [status, setStatus] = useState<Status | null>(null);
  const [documents, setDocuments] = useState<DocumentInfo[] | null>(null);
  const [uploading, setUploading] = useState<string[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [drawer, setDrawer] = useState(false);
  // null until the saved choice is read, so the theme set before paint is kept.
  const [theme, setTheme] = useState<Theme | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [atBottom, setAtBottom] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);

  const toast = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((all) => [...all.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), 5000);
  }, []);

  const loadDocuments = useCallback(async () => {
    const res = await fetch("/api/documents");
    if (res.ok)
      setDocuments(((await res.json()) as { documents: DocumentInfo[] }).documents);
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/status");
      const next = (await res.json()) as Status;
      setStatus(next);
      if (next.ready) await loadDocuments();
    } catch {
      setStatus((s) =>
        s ? { ...s, ready: false, error: "Can't reach the server. Is it running?" } : s,
      );
    }
  }, [loadDocuments]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Theme: saved choice, or the system's, kept in sync when the system changes.
  useEffect(() => {
    const saved = localStorage.getItem("ragline-theme");
    setTheme(saved === "light" || saved === "dark" ? saved : "system");
  }, []);
  useEffect(() => {
    if (!theme) return;
    applyTheme(theme);
    if (theme !== "system") return;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [theme]);
  const changeTheme = (t: Theme) => {
    setTheme(t);
    localStorage.setItem("ragline-theme", t);
  };

  // Follow the answer as it streams, unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom) el.scrollTop = el.scrollHeight;
  }, [chat.messages, atBottom]);
  const onScroll = () => {
    const el = scroller.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };
  const scrollDown = () => {
    setAtBottom(true);
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  };

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading((u) => [...u, ...files.map((f) => f.name)]);
    try {
      const form = new FormData();
      for (const f of files) form.append("files", f);
      const res = await fetch("/api/documents", { method: "POST", body: form });
      const body = (await res.json()) as { results?: UploadResult[]; error?: string };
      if (!res.ok || !body.results) throw new Error(body.error ?? "Upload failed.");
      for (const r of body.results) {
        toast(
          r.ok
            ? {
                ok: true,
                title: `Added ${r.name}`,
                detail: `${r.chunks} passages, ready to search.`,
              }
            : { ok: false, title: `Couldn't add ${r.name}`, detail: r.error },
        );
      }
      await loadDocuments();
    } catch (err) {
      toast({ ok: false, title: "Upload failed", detail: (err as Error).message });
    } finally {
      const names = new Set(files.map((f) => f.name));
      setUploading((u) => u.filter((n) => !names.has(n)));
    }
  };

  const remove = async (docId: string) => {
    const res = await fetch(`/api/documents?docId=${encodeURIComponent(docId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setDocuments((d) => d?.filter((x) => x.docId !== docId) ?? null);
      toast({ ok: true, title: `Removed ${fileName(docId)}` });
    } else {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      toast({ ok: false, title: "Couldn't remove the document", detail: body.error });
    }
  };

  const openChat = (id: string | null) => {
    if (id) chat.select(id);
    else chat.newChat();
    setDrawer(false);
    setAtBottom(true);
    setFocusKey((k) => k + 1);
  };
  const newChat = () => openChat(null);

  const deleteChat = (id: string) => {
    chat.remove(id);
    toast({ ok: true, title: "Chat deleted" });
  };

  const ready = status?.ready === true;
  const statusClass = !status ? "loading" : ready ? "ready" : "error";
  const statusText = !status
    ? "Starting…"
    : ready
      ? "Ready"
      : status.missing.length
        ? "Setup needed"
        : "Unavailable";
  const empty = chat.messages.length === 0;

  return (
    <div className={`app${drawer ? " drawer-open" : ""}`}>
      <Sidebar
        status={status}
        documents={documents}
        uploading={uploading}
        onUpload={(files) => void upload(files)}
        onDelete={remove}
        onNewChat={newChat}
        conversations={chat.conversations}
        activeId={chat.activeId}
        streaming={chat.streaming}
        onSelectChat={openChat}
        onDeleteChat={deleteChat}
        onClose={() => setDrawer(false)}
        theme={theme ?? "system"}
        onTheme={changeTheme}
        onUnlock={async (password) => {
          const res = await fetch("/api/admin", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password }),
          });
          if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            return body.error ?? "That didn't work. Try again.";
          }
          await loadStatus();
          return undefined;
        }}
        onLock={() =>
          void fetch("/api/admin", { method: "DELETE" }).then(() => loadStatus())
        }
      />
      <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />

      <main className="main">
        <header className="topbar">
          <button
            type="button"
            className="icon-btn menu-btn"
            onClick={() => setDrawer(true)}
            aria-label="Open menu"
          >
            <Icon name="menu" />
          </button>
          <span className="topbar-title">{brand.name}</span>
          <span className="topbar-spacer" />
          <span className={`status ${statusClass}`} role="status">
            <i aria-hidden="true" />
            {statusText}
          </span>
          {!empty ? (
            <button
              type="button"
              className="icon-btn"
              onClick={newChat}
              aria-label="New chat"
              title="New chat"
            >
              <Icon name="newChat" />
            </button>
          ) : null}
        </header>

        <div className="scroll" ref={scroller} onScroll={onScroll}>
          <div className="thread">
            {empty ? (
              <section className="hero" aria-labelledby="welcome">
                <div className="logo big" aria-hidden="true">
                  <Icon name="logo" />
                </div>
                <h1 id="welcome">
                  {status && !ready ? "Almost ready" : "What would you like to know?"}
                </h1>
                {status && !ready ? (
                  <SetupNotice status={status} onRetry={() => void loadStatus()} />
                ) : (
                  <>
                    <p>
                      {documents && documents.length > 0
                        ? `Answers come from your ${documents.length} ${documents.length === 1 ? "document" : "documents"}, with sources you can check.`
                        : "Add documents in the sidebar, then ask anything about them."}
                    </p>
                    {documents && documents.length > 0 ? (
                      <div className="suggestions">
                        {suggestionsFor(documents).map((q) => (
                          <button
                            key={q}
                            type="button"
                            className="suggestion"
                            onClick={() => chat.send(q)}
                            disabled={!ready}
                          >
                            <Icon name="search" />
                            {q}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </>
                )}
              </section>
            ) : (
              chat.messages.map((m, i) =>
                m.role === "user" ? (
                  <UserMessage key={m.id} message={m} />
                ) : (
                  <AssistantMessage
                    key={m.id}
                    message={m}
                    isLast={i === chat.messages.length - 1}
                    onRetry={chat.retry}
                  />
                ),
              )
            )}
          </div>
        </div>

        <div className="composer-wrap">
          {!atBottom && !empty ? (
            <button
              type="button"
              className="to-bottom"
              onClick={scrollDown}
              aria-label="Scroll to the latest message"
            >
              <Icon name="arrowDown" />
            </button>
          ) : null}
          <Composer
            busy={chat.busy}
            disabled={!ready}
            placeholder={
              ready
                ? "Ask a question about your documents…"
                : status
                  ? "Finish the setup to start"
                  : "Starting…"
            }
            onSend={(q) => {
              setAtBottom(true);
              chat.send(q);
            }}
            onStop={chat.stop}
            focusKey={focusKey}
          />
          <p className="disclaimer">
            Answers come from your documents and can contain mistakes. Check the sources.
          </p>
        </div>
      </main>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.ok ? "ok" : "err"}`}>
            <Icon name={t.ok ? "check" : "alert"} />
            <div className="toast-body">
              {t.title}
              {t.detail ? <small>{t.detail}</small> : null}
            </div>
            <button
              type="button"
              className="icon-btn small"
              aria-label="Dismiss"
              onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}
            >
              <Icon name="x" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function SetupNotice({ status, onRetry }: { status: Status; onRetry: () => void }) {
  const [copied, setCopied] = useState<string>();
  if (status.missing.length > 0) {
    return (
      <div className="notice" role="alert">
        <div className="notice-head">
          <Icon name="alert" /> One step left: add your keys
        </div>
        <p>This app needs these environment variables:</p>
        <div className="env-list">
          {status.missing.map((key) => (
            <span key={key} className="env">
              {key}
              <button
                type="button"
                className="icon-btn small"
                aria-label={`Copy ${key}`}
                onClick={() => {
                  void navigator.clipboard.writeText(`${key}=`);
                  setCopied(key);
                }}
              >
                <Icon name={copied === key ? "check" : "copy"} />
              </button>
            </span>
          ))}
        </div>
        <ol>
          <li>
            Open <code>.env.local</code> in the project folder.
          </li>
          <li>Paste each value after its name and save.</li>
          <li>
            Restart the server (<code>npm run dev</code>), then check again.
          </li>
        </ol>
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          <Icon name="retry" /> Check again
        </button>
      </div>
    );
  }
  return (
    <div className="notice" role="alert">
      <div className="notice-head">
        <Icon name="alert" /> The app can&apos;t answer yet
      </div>
      <p>{status.error ?? "Something went wrong while starting."}</p>
      <div style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          <Icon name="retry" /> Try again
        </button>
      </div>
    </div>
  );
}
