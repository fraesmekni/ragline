"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { brand } from "@/lib/brand";
import type { DocumentInfo, Status } from "@/lib/types";
import { Account } from "./Account";
import { Icon } from "./icons";
import type { Conversation } from "./useChat";

export type Theme = "light" | "dark" | "system";
export const ACCEPT = ".pdf,.docx,.html,.htm,.csv,.tsv,.md,.markdown,.txt";

/** "docs/returns-and-refunds.md" → "returns-and-refunds.md" */
export const fileName = (docId: string) => docId.split("/").pop() ?? docId;

const KINDS: Record<string, "pdf" | "word" | "web" | "csv" | "md" | "txt"> = {
  pdf: "pdf",
  docx: "word",
  html: "web",
  htm: "web",
  csv: "csv",
  tsv: "csv",
  md: "md",
  markdown: "md",
};

/** The file's kind, for its colored icon. */
function kind(docId: string) {
  return KINDS[docId.slice(docId.lastIndexOf(".") + 1).toLowerCase()] ?? "txt";
}

/** A delete button's state: a second click within 3 seconds confirms. */
function useConfirm() {
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(false), 3000);
    return () => clearTimeout(t);
  }, [confirm]);
  return [confirm, setConfirm] as const;
}

const DAY = 24 * 60 * 60 * 1000;

/** Chats grouped by when they were last used, most recent first. */
function groupByDate(chats: Conversation[]): { label: string; chats: Conversation[] }[] {
  const today = new Date().setHours(0, 0, 0, 0);
  const label = (t: number) =>
    t >= today
      ? "Today"
      : t >= today - DAY
        ? "Yesterday"
        : t >= today - 7 * DAY
          ? "Previous 7 days"
          : t >= today - 30 * DAY
            ? "Previous 30 days"
            : "Older";
  const groups: { label: string; chats: Conversation[] }[] = [];
  for (const chat of [...chats].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const name = label(chat.updatedAt);
    const last = groups[groups.length - 1];
    if (last?.label === name) last.chats.push(chat);
    else groups.push({ label: name, chats: [chat] });
  }
  return groups;
}

function ChatRow({
  chat,
  active,
  streaming,
  onSelect,
  onDelete,
}: {
  chat: Conversation;
  active: boolean;
  streaming: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [confirm, setConfirm] = useConfirm();
  return (
    <li className={`chat${active ? " active" : ""}`}>
      <button
        type="button"
        className="chat-open"
        aria-current={active ? "page" : undefined}
        title={chat.title}
        onClick={() => onSelect(chat.id)}
      >
        <Icon
          name={streaming ? "loader" : "chat"}
          className={streaming ? "icon spin" : "icon"}
        />
        <span className="chat-title">{chat.title}</span>
      </button>
      <button
        type="button"
        className={`icon-btn small row-delete${confirm ? " confirm" : ""}`}
        aria-label={
          confirm ? `Confirm: delete chat "${chat.title}"` : `Delete chat "${chat.title}"`
        }
        title={confirm ? "Click again to delete" : "Delete chat"}
        onClick={() => (confirm ? onDelete(chat.id) : setConfirm(true))}
      >
        {confirm ? "Delete" : <Icon name="trash" />}
      </button>
    </li>
  );
}

/** A sidebar section that folds; the choice is kept across visits. */
function useOpen(key: string) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (localStorage.getItem(key) === "closed") setOpen(false);
  }, [key]);
  const toggle = () =>
    setOpen((o) => {
      localStorage.setItem(key, o ? "closed" : "open");
      return !o;
    });
  return [open, toggle] as const;
}

function SectionHead({
  label,
  count,
  open,
  onToggle,
  controls,
  children,
}: {
  label: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  controls: string;
  children?: ReactNode;
}) {
  return (
    <div className="section-head">
      <button
        type="button"
        className="section-toggle"
        aria-expanded={open}
        aria-controls={controls}
        onClick={onToggle}
      >
        <Icon name="chevron" className={`icon chevron${open ? "" : " closed"}`} />
        {label}
        {count !== undefined ? <span className="count">{count}</span> : null}
      </button>
      {children}
    </div>
  );
}

function DocumentRow({
  doc,
  readOnly,
  onDelete,
}: {
  doc: DocumentInfo;
  readOnly: boolean;
  onDelete: (docId: string) => Promise<void>;
}) {
  const [confirm, setConfirm] = useConfirm();
  const [busy, setBusy] = useState(false);
  const type = kind(doc.docId);

  return (
    <li className={`doc${busy ? " busy" : ""}`}>
      <span className={`doc-icon ${type}`} aria-hidden="true">
        {type === "word" ? "DOC" : type.toUpperCase()}
      </span>
      <div className="doc-body">
        <div className="doc-name" title={doc.docId}>
          {fileName(doc.docId)}
        </div>
        <div className="doc-meta">
          {doc.chunks} {doc.chunks === 1 ? "passage" : "passages"}
          {doc.docId.startsWith("docs/") ? <span className="tag">sample</span> : null}
        </div>
      </div>
      {readOnly ? null : (
        <button
          type="button"
          className={`icon-btn small row-delete${confirm ? " confirm" : ""}`}
          disabled={busy}
          aria-label={
            confirm
              ? `Confirm: delete ${fileName(doc.docId)}`
              : `Delete ${fileName(doc.docId)}`
          }
          title={confirm ? "Click again to delete" : "Delete"}
          onClick={async () => {
            if (!confirm) return setConfirm(true);
            setBusy(true);
            try {
              await onDelete(doc.docId);
            } finally {
              setBusy(false);
              setConfirm(false);
            }
          }}
        >
          {confirm ? "Delete" : <Icon name="trash" />}
        </button>
      )}
    </li>
  );
}

/** Without login: unlock upload and delete with the admin password. */
function AdminUnlock({
  onUnlock,
}: {
  onUnlock: (password: string) => Promise<string | undefined>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!open) {
    return (
      <button type="button" className="admin-link" onClick={() => setOpen(true)}>
        <Icon name="lock" /> Manage documents
      </button>
    );
  }
  return (
    <form
      className="admin-unlock"
      method="post"
      onSubmit={async (e) => {
        e.preventDefault();
        const password = String(new FormData(e.currentTarget).get("password") ?? "");
        setBusy(true);
        setError(await onUnlock(password));
        setBusy(false);
      }}
    >
      <input
        name="password"
        type="password"
        autoComplete="current-password"
        placeholder="Admin password"
        aria-label="Admin password"
        required
        autoFocus
      />
      <button type="submit" className="btn btn-primary" disabled={busy}>
        Unlock
      </button>
      {error ? (
        <p className="login-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function Sidebar({
  status,
  documents,
  uploading,
  onUpload,
  onDelete,
  onNewChat,
  conversations,
  activeId,
  streaming,
  onSelectChat,
  onDeleteChat,
  onClose,
  theme,
  onTheme,
  onUnlock,
  onLock,
}: {
  status: Status | null;
  documents: DocumentInfo[] | null;
  uploading: string[];
  onUpload: (files: File[]) => void;
  onDelete: (docId: string) => Promise<void>;
  onNewChat: () => void;
  conversations: Conversation[];
  activeId: string | null;
  streaming: string[];
  onSelectChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  onClose: () => void;
  theme: Theme;
  onTheme: (t: Theme) => void;
  onUnlock: (password: string) => Promise<string | undefined>;
  onLock: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const readOnly = !(status?.canManage ?? false);
  const canUpload = !readOnly && status?.ready === true;
  const [chatsOpen, toggleChats] = useOpen("ragline-chats-section");
  const [docsOpen, toggleDocs] = useOpen("ragline-knowledge-section");

  return (
    <aside
      className={`sidebar${dragging ? " dragging" : ""}`}
      aria-label="Chats and knowledge"
      onDragOver={(e) => {
        if (!canUpload || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!canUpload) return;
        e.preventDefault();
        setDragging(false);
        onUpload([...e.dataTransfer.files]);
      }}
    >
      <div className="brand">
        <div className="logo" aria-hidden="true">
          <Icon name="logo" />
        </div>
        <div>
          <div className="brand-name">{brand.name}</div>
          <div className="brand-tagline">{brand.tagline}</div>
        </div>
        <button
          type="button"
          className="icon-btn drawer-close"
          onClick={onClose}
          aria-label="Close menu"
        >
          <Icon name="x" />
        </button>
      </div>

      <div className="sidebar-new">
        <button type="button" className="btn btn-outline" onClick={onNewChat}>
          <Icon name="newChat" /> New chat
        </button>
      </div>

      <div className="sidebar-scroll">
        <SectionHead
          label="Chats"
          count={conversations.length}
          open={chatsOpen}
          onToggle={toggleChats}
          controls="chat-list"
        />
        {chatsOpen ? (
          <div id="chat-list" className="chats">
            {conversations.length === 0 ? (
              <p className="list-empty">
                No chats yet. Your questions will show up here.
              </p>
            ) : (
              groupByDate(conversations).map((group) => (
                <section key={group.label} aria-label={group.label}>
                  <h3 className="group-label">{group.label}</h3>
                  <ul className="rows">
                    {group.chats.map((chat) => (
                      <ChatRow
                        key={chat.id}
                        chat={chat}
                        active={chat.id === activeId}
                        streaming={streaming.includes(chat.id)}
                        onSelect={onSelectChat}
                        onDelete={onDeleteChat}
                      />
                    ))}
                  </ul>
                </section>
              ))
            )}
          </div>
        ) : null}

        <SectionHead
          label="Knowledge"
          count={documents?.length}
          open={docsOpen}
          onToggle={toggleDocs}
          controls="doc-list"
        >
          {canUpload ? (
            <button
              type="button"
              className="icon-btn small"
              onClick={() => input.current?.click()}
              aria-label="Add documents"
              title="Add documents"
            >
              <Icon name="plus" />
            </button>
          ) : null}
        </SectionHead>
        {canUpload ? (
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              onUpload([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
        ) : null}

        {docsOpen ? (
          <div id="doc-list">
            {status?.locked ? <AdminUnlock onUnlock={onUnlock} /> : null}
            {status?.admin && status.canManage ? (
              <button type="button" className="admin-link" onClick={onLock}>
                <Icon name="lock" /> Lock document management
              </button>
            ) : null}
            {canUpload ? (
              <button
                type="button"
                className="dropzone"
                onClick={() => input.current?.click()}
              >
                <span className="dropzone-icon">
                  <Icon name="upload" />
                </span>
                <span>
                  <strong>Add documents</strong>
                  Drop PDF, Word, HTML, CSV or text files
                </span>
              </button>
            ) : null}
            <ul className="docs">
              {uploading.map((name) => (
                <li key={`up-${name}`} className="doc busy">
                  <span className={`doc-icon ${kind(name)}`} aria-hidden="true">
                    <Icon name="loader" className="icon spin" />
                  </span>
                  <div className="doc-body">
                    <div className="doc-name">{name}</div>
                    <div className="doc-meta">Reading and indexing…</div>
                  </div>
                </li>
              ))}
              {documents?.map((doc) => (
                <DocumentRow
                  key={doc.docId}
                  doc={doc}
                  readOnly={readOnly}
                  onDelete={onDelete}
                />
              ))}
              {documents && documents.length === 0 && uploading.length === 0 ? (
                <li className="list-empty">
                  No documents yet. Add some, and ask questions about them.
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </div>

      <div className="sidebar-foot">
        <Account />
        {status ? (
          <div className="setup-card">
            <div className="setup-row" title="AI model">
              <Icon name="spark" />
              <span>{status.setup.model}</span>
              {status.rerank ? (
                <span
                  className="tag accent"
                  title="Sources are re-scored for more accurate answers"
                  style={{ marginLeft: "auto" }}
                >
                  reranked
                </span>
              ) : null}
            </div>
            <div className="setup-row" title="Database">
              <Icon name="database" />
              <span>{status.setup.store}</span>
              {status.hybrid ? (
                <span
                  className="tag accent"
                  title="Keyword and vector search together"
                  style={{ marginLeft: "auto" }}
                >
                  hybrid
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="foot-row">
          <a
            className="powered"
            href="https://github.com/fraesmekni/ragline"
            target="_blank"
            rel="noopener noreferrer"
          >
            Built with Ragline
          </a>
          <div className="theme-switch" role="group" aria-label="Theme">
            {(["light", "system", "dark"] as const).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={theme === t}
                aria-label={`${t[0].toUpperCase()}${t.slice(1)} theme`}
                title={`${t[0].toUpperCase()}${t.slice(1)}`}
                onClick={() => onTheme(t)}
              >
                <Icon name={t === "light" ? "sun" : t === "dark" ? "moon" : "monitor"} />
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
