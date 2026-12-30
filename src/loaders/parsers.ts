import type { DocSection } from "../types";
import { parseCsv, parseTsv } from "./csv";
import { parseDocx } from "./docx";
import { parseHtml } from "./html";
import { SkipFileError } from "./skip";

/** What a parser extracts from one file. */
export interface ParsedFile {
  text: string;
  metadata?: Record<string, unknown>;
  sections?: DocSection[];
}

/**
 * Turns a file's bytes into text. Throw `SkipFileError` to skip a file with a
 * reason (it is reported in `ingest()`'s result); any other error stops the ingest.
 */
export type FileParser = (bytes: Uint8Array, docId: string) => Promise<ParsedFile>;

export { SkipFileError } from "./skip";

const decoder = new TextDecoder("utf-8");

/** Decodes UTF-8 and drops a leading byte-order mark. */
function decode(bytes: Uint8Array): string {
  return decoder.decode(bytes).replace(/^\uFEFF/, "");
}

/** Plain text, as is. */
export const parseText: FileParser = async (bytes) => ({ text: decode(bytes) });

/** Parses a simple YAML front matter block: `key: value` lines and `[a, b]` lists. */
function parseFrontMatter(block: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const line of block.split("\n")) {
    const match = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const [, key, raw] = match;
    const value = raw.trim();
    if (!value) continue;
    if (value.startsWith("[") && value.endsWith("]")) {
      out[key] = value
        .slice(1, -1)
        .split(",")
        .map((v) => unquote(v.trim()))
        .filter(Boolean);
    } else if (value === "true" || value === "false") {
      out[key] = value === "true";
    } else if (/^-?\d+(\.\d+)?$/.test(value)) {
      out[key] = Number(value);
    } else {
      out[key] = unquote(value);
    }
  }
  return out;
}

function unquote(value: string): string {
  return /^(["']).*\1$/.test(value) ? value.slice(1, -1) : value;
}

/**
 * Markdown, kept as Markdown (LLMs read it well). Front matter is removed from
 * the text and stored as metadata; the title comes from the front matter or
 * the first `# heading`.
 */
export const parseMarkdown: FileParser = async (bytes) => {
  let text = decode(bytes).replace(/\r\n?/g, "\n");
  let metadata: Record<string, unknown> = {};

  const fm = /^---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(text);
  if (fm) {
    metadata = parseFrontMatter(fm[1]);
    text = text.slice(fm[0].length);
  }
  if (metadata.title === undefined) {
    const heading = /^#[ \t]+(.+?)[ \t#]*$/m.exec(text);
    if (heading) metadata.title = heading[1];
  }
  return { text, metadata };
};

/** The few unpdf functions the PDF parser uses. */
interface PdfLib {
  getDocumentProxy(data: Uint8Array): Promise<unknown>;
  extractText(
    pdf: unknown,
    opts: { mergePages: false },
  ): Promise<{ totalPages: number; text: string[] }>;
  getMeta(pdf: unknown): Promise<{ info: Record<string, unknown> }>;
}

async function loadPdfLib(): Promise<PdfLib> {
  try {
    return (await import("unpdf")) as unknown as PdfLib;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") {
      throw new Error("Loading PDFs needs the unpdf package: run `npm install unpdf`.", {
        cause: err,
      });
    }
    throw err;
  }
}

/**
 * PDF, one section per page, so every chunk knows its page number. Scanned
 * PDFs (images with no text layer) are skipped, as OCR is not supported.
 */
export const parsePdf: FileParser = async (bytes) => {
  const lib = await loadPdfLib();
  let pdf: unknown;
  let pages: string[];
  try {
    // pdf.js may take ownership of the buffer, so give it a copy.
    pdf = await lib.getDocumentProxy(new Uint8Array(bytes));
    pages = (await lib.extractText(pdf, { mergePages: false })).text;
  } catch (err) {
    throw new SkipFileError(`unreadable PDF (${(err as Error).message})`);
  }

  const sections: DocSection[] = pages
    .map((text, i) => ({ text: text.trim(), metadata: { page: i + 1 } }))
    .filter((s) => s.text.length > 0);
  if (sections.length === 0) {
    throw new SkipFileError("no extractable text (scanned PDF? OCR is not supported)");
  }

  const metadata: Record<string, unknown> = { pages: pages.length };
  try {
    const title = (await lib.getMeta(pdf)).info.Title;
    if (typeof title === "string" && title.trim()) metadata.title = title.trim();
  } catch {
    // Metadata is optional.
  }
  return { text: sections.map((s) => s.text).join("\n\n"), metadata, sections };
};

/** The parsers used by default, by file extension. */
export const defaultParsers: Record<string, FileParser> = {
  ".txt": parseText,
  ".md": parseMarkdown,
  ".markdown": parseMarkdown,
  ".pdf": parsePdf,
  ".docx": parseDocx,
  ".html": parseHtml,
  ".htm": parseHtml,
  ".csv": parseCsv,
  ".tsv": parseTsv,
};
