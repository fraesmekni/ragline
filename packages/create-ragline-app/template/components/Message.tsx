"use client";

import { useState } from "react";
import type { Source } from "@/lib/types";
import { Icon } from "./icons";
import { Markdown } from "./Markdown";
import type { Message as ChatMessage } from "./useChat";

function SourceList({
  sources,
  active,
  onSelect,
}: {
  sources: Source[];
  active?: number;
  onSelect: (n?: number) => void;
}) {
  const open = sources.find((s) => s.n === active);
  return (
    <div className="sources">
      <div className="sources-label">
        <Icon name="book" />
        {sources.length === 1 ? "1 source" : `${sources.length} sources`}
      </div>
      <div className="source-list">
        {sources.map((s) => (
          <button
            key={s.n}
            type="button"
            className={`source${active === s.n ? " active" : ""}`}
            onClick={() => onSelect(active === s.n ? undefined : s.n)}
            aria-expanded={active === s.n}
            title={s.docId}
          >
            <span className="source-n">{s.n}</span>
            <span className="source-title">{s.title}</span>
            {s.page ? <span className="source-page">p. {s.page}</span> : null}
            {s.row ? <span className="source-page">row {s.row}</span> : null}
            {s.keywordMatch ? <span className="tag accent">exact match</span> : null}
          </button>
        ))}
      </div>
      {open ? (
        <div className="source-panel" role="region" aria-label={`Source ${open.n}`}>
          <div className="source-panel-head">
            <span className="source-n">{open.n}</span>
            <span>
              {open.title}
              {open.page ? (
                <span className="source-page"> · page {open.page}</span>
              ) : null}
              {open.row ? <span className="source-page"> · row {open.row}</span> : null}
            </span>
            <button
              type="button"
              className="icon-btn small"
              onClick={() => onSelect(undefined)}
              aria-label="Close source"
            >
              <Icon name="x" />
            </button>
          </div>
          <blockquote>{open.text}</blockquote>
        </div>
      ) : null}
    </div>
  );
}

export function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="msg msg-user">
      <div className="bubble">{message.content}</div>
    </div>
  );
}

export function AssistantMessage({
  message,
  isLast,
  onRetry,
}: {
  message: ChatMessage;
  isLast: boolean;
  onRetry: () => void;
}) {
  const [active, setActive] = useState<number>();
  const [copied, setCopied] = useState(false);
  const sources = message.sources ?? [];
  const streaming = message.status === "streaming";
  const finished = message.status === "done" || message.status === "stopped";

  const copy = async () => {
    await navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="msg msg-ai">
      <div className="logo" aria-hidden="true">
        <Icon name="logo" />
      </div>
      <div
        className="msg-body"
        aria-live={streaming ? "polite" : undefined}
        aria-busy={streaming}
      >
        {message.status === "searching" ? (
          <div className="thinking">
            <span className="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            Searching your documents
          </div>
        ) : null}

        {message.content || streaming ? (
          <Markdown
            text={message.content}
            streaming={streaming}
            sourceCount={sources.length}
            active={active}
            onCite={(n) => setActive((cur) => (cur === n ? undefined : n))}
          />
        ) : null}

        {message.status === "stopped" ? <p className="no-sources">Stopped.</p> : null}

        {message.status === "error" ? (
          <div className="msg-error" role="alert">
            <Icon name="alert" />
            <span>{message.error}</span>
            {isLast ? (
              <button type="button" className="btn btn-ghost" onClick={onRetry}>
                <Icon name="retry" /> Retry
              </button>
            ) : null}
          </div>
        ) : null}

        {sources.length > 0 ? (
          <SourceList sources={sources} active={active} onSelect={setActive} />
        ) : message.status !== "searching" && message.status !== "error" ? (
          <p className="no-sources">No matching passages in your documents.</p>
        ) : null}

        {finished && message.content ? (
          <div className="msg-actions">
            <button
              type="button"
              className="icon-btn small"
              onClick={copy}
              aria-label="Copy answer"
              title="Copy"
            >
              <Icon name={copied ? "check" : "copy"} />
            </button>
            {isLast ? (
              <button
                type="button"
                className="icon-btn small"
                onClick={onRetry}
                aria-label="Ask again"
                title="Ask again"
              >
                <Icon name="retry" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
