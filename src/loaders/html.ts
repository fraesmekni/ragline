import type { FileParser } from "./parsers";
import { SkipFileError } from "./skip";
import { decodeBytes, decodeEntities, tidyLines } from "./text";

/** Elements whose content is never document text. */
const DROPPED = ["script", "style", "noscript", "template", "svg", "canvas", "iframe"];
/** Page furniture repeated on every page of a site. */
const BOILERPLATE = ["nav", "footer"];

/** The charset declared in the first bytes of the page, if any. */
function declaredCharset(bytes: Uint8Array): string | undefined {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  return /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

function removeElements(html: string, names: string[]): string {
  let out = html;
  for (const name of names) {
    out = out.replace(new RegExp(`<${name}\\b[\\s\\S]*?</${name}\\s*>`, "gi"), " ");
  }
  return out;
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  ).exec(tag);
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3]).trim() : undefined;
}

/** Converts HTML to Markdown-like text: headings, lists, tables and paragraphs. */
export function htmlToText(html: string): string {
  let s = html;
  // Keep preformatted text as is, away from the whitespace clean-up.
  const pres: string[] = [];
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_, inner: string) => {
    pres.push(decodeEntities(inner.replace(/<[^>]*>/g, "")).replace(/^\n|\n$/g, ""));
    return `\n\n\uE000${pres.length - 1}\uE000\n\n`;
  });
  s = s.replace(/\s+/g, " ");
  s = s.replace(
    /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi,
    (_, level: string, inner: string) => {
      const text = stripTags(inner);
      return text ? `\n\n${"#".repeat(Number(level))} ${text}\n\n` : " ";
    },
  );
  // A table row becomes one line, whatever its cells contain (Word puts a <p> in each).
  s = s.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi, (_, row: string) => {
    const cells = [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)(?=<t[dh]\b|$)/gi)].map((m) =>
      stripTags(m[1]),
    );
    return cells.some(Boolean) ? `\n\uE003| ${cells.join(" | ")} |\n` : " ";
  });
  s = s.replace(/<li\b[^>]*>/gi, "\n- ");
  s = s.replace(/<br\b[^>]*>/gi, "\n");
  s = s.replace(
    /<\/?(p|div|section|article|main|header|aside|blockquote|ul|ol|dl|dt|dd|table|thead|tbody|tfoot|figure|figcaption|form|fieldset|address|details|summary|hr)\b[^>]*>/gi,
    "\n\n",
  );
  s = decodeEntities(s.replace(/<[^>]*>/g, ""));
  s = tidyLines(s)
    // Rows of one table stay together, without empty lines between them.
    .replace(/\uE003(.*)\n+(?=\uE003)/g, "\uE003$1\n")
    .replace(/\uE003/g, "")
    // Word exports lists as paragraphs starting with a bullet symbol.
    .replace(/^[·•▪◦] (?=\S)/gm, "- ")
    .replace(/^- *$/gm, "");
  s = tidyLines(s);
  return s.replace(/\uE000(\d+)\uE000/g, (_, i: string) => pres[Number(i)]);
}

/**
 * HTML, such as a saved web page or exported docs, as Markdown-like text.
 * Scripts, styles, navigation and footers are left out, and only the `<main>`
 * element is read when there is one. The title comes from `<title>` or the
 * first `<h1>`, and the description and language are kept as metadata.
 */
export const parseHtml: FileParser = async (bytes) => {
  let html = decodeBytes(bytes, declaredCharset(bytes)).replace(/\r\n?/g, "\n");
  html = html.replace(/<!--[\s\S]*?-->/g, " ");

  const metadata: Record<string, unknown> = {};
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const lang = attribute(/<html\b[^>]*>/i.exec(html)?.[0] ?? "", "lang");
  const description = [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map((m) => m[0])
    .find((tag) => /\bname\s*=\s*["']?description\b/i.test(tag));

  html = removeElements(html, ["head", ...DROPPED]);
  const main = /<main\b[^>]*>([\s\S]*)<\/main\s*>/i.exec(html);
  if (main) html = main[1];
  html = removeElements(html, BOILERPLATE);

  const text = htmlToText(html);
  if (!text) throw new SkipFileError("no text in the HTML");

  const title =
    (titleTag && stripTags(titleTag[1])) || /^# (.+)$/m.exec(text)?.[1]?.trim();
  if (title) metadata.title = title;
  const content = description && attribute(description, "content");
  if (content) metadata.description = content;
  if (lang) metadata.lang = lang;
  return { text, metadata };
};
