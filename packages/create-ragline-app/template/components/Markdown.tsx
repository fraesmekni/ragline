import { Fragment, type ReactNode } from "react";

/**
 * A small Markdown renderer for answers: paragraphs, headings, lists, quotes,
 * code, bold, italic, links and [1] citations. It builds React elements and
 * never injects HTML, so text from a document can't add markup to the page.
 */

type Block =
  | { kind: "p" | "quote"; text: string }
  | { kind: "h"; text: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "code"; text: string };

export function parseBlocks(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i++;
    } else if (line.trimStart().startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith("```"))
        code.push(lines[i++]);
      i++; // closing fence (or end of a still-streaming answer)
      blocks.push({ kind: "code", text: code.join("\n") });
    } else if (/^#{1,6}\s/.test(line)) {
      blocks.push({ kind: "h", text: line.replace(/^#{1,6}\s+/, "") });
      i++;
    } else if (/^\s*[-*•]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const marker = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/;
      const items: string[] = [];
      while (i < lines.length && marker.test(lines[i])) {
        let item = lines[i++].replace(marker, "");
        // Continuation lines, indented under the item.
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !marker.test(lines[i])) {
          item += ` ${lines[i++].trim()}`;
        }
        items.push(item);
      }
      blocks.push({ kind: ordered ? "ol" : "ul", items });
    } else if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith(">"))
        quote.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push({ kind: "quote", text: quote.join(" ") });
    } else {
      const para: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !/^(#{1,6}\s|```|>|\s*[-*•]\s+|\s*\d+[.)]\s+)/.test(lines[i])
      ) {
        para.push(lines[i++]);
      }
      blocks.push({ kind: "p", text: para.join("\n") });
    }
  }
  return blocks;
}

const INLINE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))|(\[\d+(?:\s*,\s*\d+)*\])/g;

interface InlineContext {
  sourceCount: number;
  active?: number;
  onCite?: (n: number) => void;
}

function renderInline(text: string, ctx: InlineContext): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const [token] = m;
    if (m[1]) {
      out.push(<code key={key++}>{token.slice(1, -1)}</code>);
    } else if (m[2]) {
      out.push(<strong key={key++}>{renderInline(token.slice(2, -2), ctx)}</strong>);
    } else if (m[3]) {
      out.push(<em key={key++}>{renderInline(token.slice(1, -1), ctx)}</em>);
    } else if (m[4]) {
      const label = token.slice(1, token.indexOf("]("));
      out.push(
        <a key={key++} href={m[5]} target="_blank" rel="noopener noreferrer nofollow">
          {label}
        </a>,
      );
    } else {
      const numbers = token
        .slice(1, -1)
        .split(",")
        .map((n) => Number(n.trim()));
      if (numbers.every((n) => n >= 1 && n <= ctx.sourceCount)) {
        for (const n of numbers) {
          out.push(
            <button
              key={key++}
              type="button"
              className={`cite${ctx.active === n ? " active" : ""}`}
              onClick={() => ctx.onCite?.(n)}
              aria-label={`Show source ${n}`}
            >
              {n}
            </button>,
          );
        }
      } else {
        out.push(token);
      }
    }
    last = start + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Keeps single line breaks inside a paragraph. */
function withBreaks(text: string, ctx: InlineContext): ReactNode[] {
  return text
    .split("\n")
    .flatMap((line, i) => [
      i > 0 ? <br key={`br${i}`} /> : null,
      <Fragment key={`l${i}`}>{renderInline(line, ctx)}</Fragment>,
    ]);
}

export function Markdown({
  text,
  streaming = false,
  ...ctx
}: { text: string; streaming?: boolean } & InlineContext) {
  const blocks = parseBlocks(text);
  const caret = streaming ? <span className="caret" aria-hidden="true" /> : null;
  if (blocks.length === 0) return <div className="prose">{caret}</div>;
  return (
    <div className="prose">
      {blocks.map((b, i) => {
        const end = i === blocks.length - 1 ? caret : null;
        switch (b.kind) {
          case "h":
            return (
              <h3 key={i}>
                {renderInline(b.text, ctx)}
                {end}
              </h3>
            );
          case "code":
            return (
              <Fragment key={i}>
                <pre>
                  <code>{b.text}</code>
                </pre>
                {end}
              </Fragment>
            );
          case "quote":
            return (
              <blockquote key={i}>
                {renderInline(b.text, ctx)}
                {end}
              </blockquote>
            );
          case "ul":
          case "ol": {
            const List = b.kind;
            return (
              <List key={i}>
                {b.items.map((item, j) => (
                  <li key={j}>
                    {renderInline(item, ctx)}
                    {j === b.items.length - 1 ? end : null}
                  </li>
                ))}
              </List>
            );
          }
          default:
            return (
              <p key={i}>
                {withBreaks(b.text, ctx)}
                {end}
              </p>
            );
        }
      })}
    </div>
  );
}
