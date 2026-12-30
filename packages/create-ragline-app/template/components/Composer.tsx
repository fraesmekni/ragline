"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

const MAX_LENGTH = 2000;

export function Composer({
  busy,
  disabled,
  placeholder,
  onSend,
  onStop,
  focusKey,
}: {
  busy: boolean;
  disabled: boolean;
  placeholder: string;
  onSend: (text: string) => void;
  onStop: () => void;
  /** Changes when the composer should take focus, e.g. after "New chat". */
  focusKey: number;
}) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  // Grow with the text, up to the CSS max-height.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  // Focus on devices with a mouse only: on phones it would pop up the keyboard.
  useEffect(() => {
    if (!disabled && matchMedia("(pointer: fine)").matches) ref.current?.focus();
  }, [focusKey, disabled]);

  const submit = () => {
    if (busy || disabled || !text.trim()) return;
    onSend(text);
    setText("");
  };

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label htmlFor="question" className="sr-only">
        Your question
      </label>
      <textarea
        id="question"
        ref={ref}
        rows={1}
        value={text}
        maxLength={MAX_LENGTH}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <div className="composer-bar">
        <span className="composer-hint">
          {text.length > MAX_LENGTH * 0.8 ? (
            `${text.length} / ${MAX_LENGTH}`
          ) : (
            <>
              <kbd>Enter</kbd> to send · <kbd>Shift + Enter</kbd> for a new line
            </>
          )}
        </span>
        {busy ? (
          <button
            type="button"
            className="send stop"
            onClick={onStop}
            aria-label="Stop answering"
            title="Stop"
          >
            <Icon name="stop" />
          </button>
        ) : (
          <button
            type="submit"
            className="send"
            disabled={disabled || !text.trim()}
            aria-label="Send"
            title="Send"
          >
            <Icon name="send" />
          </button>
        )}
      </div>
    </form>
  );
}
