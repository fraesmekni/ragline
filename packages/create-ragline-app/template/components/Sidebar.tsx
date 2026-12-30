"use client";

import { useEffect, useRef, useState } from "react";
import { brand } from "@/lib/brand";
import type { DocumentInfo, Status } from "@/lib/types";
import { Icon } from "./icons";

export type Theme = "light" | "dark" | "system";
export const ACCEPT = ".pdf,.md,.markdown,.txt";

/** "docs/returns-and-refunds.md" → "returns-and-refunds.md" */
export const fileName = (docId: string) => docId.split("/").pop() ?? docId;

function kind(docId: string): "pdf" | "md" | "txt" {
  const ext = docId.slice(docId.lastIndexOf(".") + 1).toLowerCase();
  return ext === "pdf" ? "pdf" : ext === "md" || ext === "markdown" ? "md" : "txt";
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
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const type = kind(doc.docId);

  // A second click within 3 seconds confirms the delete.
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(false), 3000);
    return () => clearTimeout(t);
  }, [confirm]);

  return (
    <li className={`doc${busy ? " busy" : ""}`}>
      <span className={`doc-icon ${type}`} aria-hidden="true">
        {type.toUpperCase()}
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
          className={`icon-btn small doc-delete${confirm ? " confirm" : ""}`}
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

export function Sidebar({
  status,
  documents,
  uploading,
  onUpload,
  onDelete,
  onNewChat,
  onClose,
  theme,
  onTheme,
}: {
  status: Status | null;
  documents: DocumentInfo[] | null;
  uploading: string[];
  onUpload: (files: File[]) => void;
  onDelete: (docId: string) => Promise<void>;
  onNewChat: () => void;
  onClose: () => void;
  theme: Theme;
  onTheme: (t: Theme) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const readOnly = status?.readOnly ?? false;
  const canUpload = !readOnly && status?.ready === true;

  return (
    <aside
      className={`sidebar${dragging ? " dragging" : ""}`}
      aria-label="Knowledge base"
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

      <div className="section-head">
        Knowledge
        {documents ? <span className="count">{documents.length}</span> : null}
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
      </div>

      {canUpload ? (
        <>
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
              Drop PDF, Markdown or text files
            </span>
          </button>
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
        </>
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
          <li className="docs-empty">
            No documents yet. Add some, and ask questions about them.
          </li>
        ) : null}
      </ul>

      <div className="sidebar-foot">
        {status ? (
          <div className="setup-card">
            <div className="setup-row" title="AI model">
              <Icon name="spark" />
              <span>{status.setup.model}</span>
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
